// Native 26.3 mesher gate: real 26.3 models/blockstates/textures + real
// Java-server chunks, no 1.8 tables involved.
// Run: node tests/test-mesher263.mjs
import fs from 'node:fs';
import { decodePng } from '../app/js/util/png.js';
import { Atlas } from '../app/js/render/atlas.js';
import { ModelStore } from '../app/js/render/models.js';
import { initBlocks263, defaultState263, blockForState } from '../app/js/world/blocks263.js';
import { initShapes263 } from '../app/js/world/shapes263.js';
import { initRender263, emission263, renderShape263, isInvisible263 } from '../app/js/world/render263.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initTint263, grassColor263 } from '../app/js/render/tint263.js';
import { Chunk263, Section263, PalettedContainer263, MIN_Y, SECTION_COUNT, BLOCKS_PER_SECTION, BLOCK_STATE_COUNT, BIOME_COUNT } from '../app/js/world/chunk263.js';
import { World263 } from '../app/js/world/world263.js';
import { Mesher263, buildSlice263, SliceWorld263 } from '../app/js/render/mesher263.js';

const root = new URL('../', import.meta.url).pathname;
const assets = root + 'external/remote/MINECRAFT/client/assets/minecraft/';
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

// ---- real 26.3 assets ----
const t0 = Date.now();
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

// ---- native registries ----
const statesData = readJson(root + 'app/data/mc263-states.json');
const blocksData = readJson(root + 'app/data/mc263-blocks.json');
const shapesData = readJson(root + 'app/data/mc263-shapes.json');
const renderData = readJson(root + 'app/data/mc263-render.json');
const biomesData = readJson(root + 'app/data/mc263-biomes.json');
const grass = decodePng(fs.readFileSync(assets + 'textures/colormap/grass.png'));
const foliage = decodePng(fs.readFileSync(assets + 'textures/colormap/foliage.png'));
initBlocks263(blocksData);
initShapes263(shapesData);
initRender263(renderData);
initBiomes263(biomesData);
initTint263(grass.data, foliage.data);
const mesher = new Mesher263(store, statesData);
console.log(`assets: ${Object.keys(blockstates).length} blockstates, ${Object.keys(models).length} models, ${textures.length} textures, atlas ${atlas.size}px, ${Date.now() - t0} ms`);

// ---- sprite layer classification (26.3 ChunkSectionLayer) ----
check('stone solid layer', atlas.layer('block/stone') === 0, String(atlas.layer('block/stone')));
check('glass cutout layer', atlas.layer('block/glass') === 1, String(atlas.layer('block/glass')));
check('leaves cutout layer', atlas.layer('block/oak_leaves') === 1, String(atlas.layer('block/oak_leaves')));
check('stained glass translucent layer', atlas.layer('block/white_stained_glass') === 2, String(atlas.layer('block/white_stained_glass')));
check('water translucent layer', atlas.layer('block/water_still') === 2, String(atlas.layer('block/water_still')));
check('lava solid layer', atlas.layer('block/lava_still') === 0, String(atlas.layer('block/lava_still')));
check('glass model quads cutout', store.bakeModel('minecraft:block/glass').quads.every((q) => q.layer === 1));
check('stained glass model quads translucent', store.bakeModel('minecraft:block/white_stained_glass').quads.every((q) => q.layer === 2));
check('stone model quads solid', store.bakeModel('minecraft:block/stone').quads.every((q) => q.layer === 0));

// ---- tint anchors ----
const plains = biomesData.biomes.find((b) => b.name === 'plains').id;
const swamp = biomesData.biomes.find((b) => b.name === 'swamp').id;
const badlands = biomesData.biomes.find((b) => b.name === 'badlands').id;
check('plains grass from colormap', grassColor263(plains, 0, 0) !== 0 && grassColor263(plains, 0, 0) !== 0xffffff, '#' + grassColor263(plains, 0, 0).toString(16));
check('badlands grass override', grassColor263(badlands, 0, 0) === 9470285, String(grassColor263(badlands, 0, 0)));
check('swamp grass modifier', [0x4c763c, 0x6a7039].includes(grassColor263(swamp, 8, 8)), grassColor263(swamp, 8, 8).toString(16));

// ---- synthetic single-block scenes ----
function scene(state, sy = 4) {
  const w = new World263();
  const c = new Chunk263(0, 0);
  w.setChunk(c);
  c.setState(8, sy * 16 + MIN_Y + 8, 8, state);
  return buildSlice263(w, 0, sy, 0);
}
function meshScene(state) {
  const sl = scene(state);
  return mesher.buildSection(new SliceWorld263(sl), 0, 4, 0);
}
const verts = (arr) => arr.length / 20;

const stoneMesh = meshScene(defaultState263('stone'));
check('stone 6 quads / 24 verts', verts(stoneMesh.solid) === 24, String(verts(stoneMesh.solid)));
check('stone no cutout/translucent', stoneMesh.cutout.length === 0 && stoneMesh.translucent.length === 0);
check('stone vis connected', stoneMesh.vis[0] === 63, String(stoneMesh.vis[0]));

const glassMesh = meshScene(defaultState263('glass'));
check('glass 24 cutout verts', verts(glassMesh.cutout) === 24, String(verts(glassMesh.cutout)));
check('glass no solid/translucent', glassMesh.solid.length === 0 && glassMesh.translucent.length === 0);

const tintedMesh = meshScene(defaultState263('white_stained_glass'));
check('stained glass 24 translucent verts', verts(tintedMesh.translucent) === 24, String(verts(tintedMesh.translucent)));

const waterMesh = meshScene(defaultState263('water'));
check('water renders in translucent pass', verts(waterMesh.translucent) > 0, String(verts(waterMesh.translucent)));
check('water does not render solid', waterMesh.solid.length === 0);
check('water surface below block top', (() => {
  let maxY = -1;
  for (let i = 0; i < waterMesh.translucent.length; i += 20) {
    const b = waterMesh.translucent;
    const y = (b[i + 2] | (b[i + 3] << 8)) / 2048 - 8;
    maxY = Math.max(maxY, y);
  }
  return maxY > 8 && maxY < 9;
})(), 'max surface y');

const leavesMesh = meshScene(defaultState263('oak_leaves'));
check('leaves render cutout', verts(leavesMesh.cutout) > 0);

// Waterlogged slab: both the slab model and a water volume.
import { encode } from '../app/js/net/mc-states.js';
const wlState = encode(statesData, 'oak_slab', { type: 'bottom', waterlogged: 'true' });
const wl = meshScene(wlState);
check('waterlogged slab has model+fluid', wl.solid.length + wl.cutout.length > 0 && verts(wl.translucent) > 0,
  `solid ${wl.solid.length}, cutout ${wl.cutout.length}, trans ${verts(wl.translucent)}`);

// ---- real Java-server chunks ----
const NAME = process.env.ORACLE_NAME || 'seed42';
const manifest = readJson(root + `tests/fixtures/263-oracle-${NAME}.json`);
const bin = fs.readFileSync(root + `tests/fixtures/263-oracle-${NAME}.bin`);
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
  }
  world.setChunk(c);
}

const solidInvisible = new Map();
const unresolved = new Map();
function readVert(buf, i) {
  return [
    (buf[i] | (buf[i + 1] << 8)) / 2048 - 8,
    (buf[i + 2] | (buf[i + 3] << 8)) / 2048 - 8,
    (buf[i + 4] | (buf[i + 5] << 8)) / 2048 - 8,
  ];
}

let sections = 0, totalVerts = 0, solidVerts = 0, cutoutVerts = 0, transVerts = 0;
let badBounds = 0, badUv = 0, zeroGeometry = 0, chunkGeometry = 0;
let meshMs = 0, buildMs = 0;
const hashes = [];
function hashBuf(buf) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < buf.length; i++) { h ^= buf[i]; h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
function validate(m, label) {
  for (const [name, buf] of [['solid', m.solid], ['cutout', m.cutout], ['translucent', m.translucent]]) {
    if (buf.length % 20) { check(`${label} ${name} stride`, false, String(buf.length)); continue; }
    for (let i = 0; i < buf.length; i += 20) {
      const [x, y, z] = readVert(buf, i);
      if (!(x >= -1.5 && x <= 17.5 && y >= -1.5 && y <= 17.5 && z >= -1.5 && z <= 17.5)) { badBounds++; break; }
      const u = (buf[i + 8] | (buf[i + 9] << 8)) / 65535;
      const v = (buf[i + 10] | (buf[i + 11] << 8)) / 65535;
      if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) { badUv++; break; }
    }
  }
}

const tMesh = Date.now();
for (const c of world.chunksInOrder()) {
  let chunkAny = false;
  for (let sy = 0; sy < SECTION_COUNT; sy++) {
    const sec = c.sections[sy];
    if ((sec.nonEmpty | 0) === 0 && (sec.fluids | 0) === 0) continue;
    const tb = Date.now();
    const sl = buildSlice263(world, c.x, sy, c.z);
    const slice = new SliceWorld263(sl);
    const tm = Date.now();
    const m = mesher.buildSection(slice, c.x, sy, c.z);
    buildMs += Date.now() - tb;
    meshMs += Date.now() - tm;
    sections++;
    const sv = verts(m.solid), cv = verts(m.cutout), tv = verts(m.translucent);
    solidVerts += sv; cutoutVerts += cv; transVerts += tv;
    if (sv + cv + tv > 0) chunkAny = true;
    else if ((sec.nonEmpty | 0) > 0) zeroGeometry++;
    totalVerts += sv + cv + tv;
    validate(m, `chunk ${c.x},${c.z} sy ${sy}`);
    hashes.push(hashBuf(m.solid) ^ hashBuf(m.cutout) ^ hashBuf(m.translucent));
    // Every state with a model must resolve one; every invisible state must be air/fluid/technical.
    for (let i = 0; i < 4096; i++) {
      const st = sec.blocks.get(i);
      if (st === 0) continue;
      if (isInvisible263(st)) {
        const b = blockForState(st);
        const n = b ? b.name : '?';
        if (!['air', 'cave_air', 'void_air', 'water', 'lava', 'bubble_column', 'light', 'barrier', 'structure_void'].includes(n)) {
          solidInvisible.set(n, (solidInvisible.get(n) || 0) + 1);
        }
        continue;
      }
      const mdl = mesher.getModel(st, c.x * 16 + (i & 15), sy * 16 + MIN_Y + (i >> 8), c.z * 16 + ((i >> 4) & 15));
      if (!mdl) { const b = blockForState(st); unresolved.set(b ? b.name : '#0', (unresolved.get(b ? b.name : '#0') || 0) + 1); }
    }
  }
  if (chunkAny) chunkGeometry++;
}
const meshWall = Date.now() - tMesh;

check('all oracle chunks have geometry', chunkGeometry === count, `${chunkGeometry}/${count}`);
check('no vertex bounds escapes', badBounds === 0, String(badBounds));
check('no uv escapes', badUv === 0, String(badUv));
check('every modelled state resolves', unresolved.size === 0, [...unresolved].slice(0, 8).map(([n, v]) => n + '×' + v).join(', '));
check('no invisible non-air/fluid shapes', solidInvisible.size === 0, JSON.stringify([...solidInvisible].slice(0, 8)));
check('substantial geometry', totalVerts > 100000, String(totalVerts));

// Determinism: re-mesh one section and compare.
let det = null;
for (const c of world.chunksInOrder()) {
  for (let sy = 0; sy < SECTION_COUNT; sy++) {
    const sec = c.sections[sy];
    if ((sec.nonEmpty | 0) < 1000) continue;
    const sl = new SliceWorld263(buildSlice263(world, c.x, sy, c.z));
    const a = mesher.buildSection(sl, c.x, sy, c.z);
    const sl2 = new SliceWorld263(buildSlice263(world, c.x, sy, c.z));
    const b = mesher.buildSection(sl2, c.x, sy, c.z);
    det = hashBuf(a.solid) === hashBuf(b.solid) && a.cutout.length === b.cutout.length && a.translucent.length === b.translucent.length;
    break;
  }
  if (det !== null) break;
}
check('mesh is deterministic', det === true);

const mem = process.memoryUsage();
console.log(`oracle ${NAME}: ${count} chunks, ${sections} generated sections`);
console.log(`vertices: ${totalVerts} (solid ${solidVerts}, cutout ${cutoutVerts}, translucent ${transVerts}); zero-geometry solid sections ${zeroGeometry}`);
console.log(`mesh wall ${meshWall} ms (slice ${buildMs} ms, mesh ${meshMs} ms), ${(totalVerts / Math.max(1, meshMs)).toFixed(0)} verts/ms`);
console.log(`hash roll ${hashes.reduce((a, b) => (a ^ b) >>> 0, 0)}; rss ${(mem.rss / 1048576).toFixed(0)} MiB`);

console.log(`mesher263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 25)) console.log('  FAIL ' + f);
  process.exit(1);
}
