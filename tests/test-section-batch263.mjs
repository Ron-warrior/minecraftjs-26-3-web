// Terrain section batching (client half + wasm k_section_batch_build +
// renderer/worker wiring) on real 26.3 assets and a built 26.3 world.
//
// Run: node tests/test-section-batch263.mjs
import fs from 'node:fs';
import { decodePng } from '../app/js/util/png.js';
import { Atlas } from '../app/js/render/atlas.js';
import { ModelStore } from '../app/js/render/models.js';
import { initBlocks263, defaultState263 } from '../app/js/world/blocks263.js';
import { initShapes263 } from '../app/js/world/shapes263.js';
import { initRender263 } from '../app/js/world/render263.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initTint263 } from '../app/js/render/tint263.js';
import { Chunk263, MIN_Y } from '../app/js/world/chunk263.js';
import { World263 } from '../app/js/world/world263.js';
import { Mesher263, buildSlice263, SliceWorld263 } from '../app/js/render/mesher263.js';
import { WasmSection263 } from '../app/js/render/mesh-wasm263.js';
import { sectionKey } from '../app/js/world/section-key.js';
import { setPlatform } from '../app/js/platform/platform.js';
import { FORMAT } from '../app/js/gfx/device.js';
import { Renderer } from '../app/js/render/renderer.js';
import { MeshService } from '../app/js/render/mesh-service.js';
import {
  BATCH_AXIS, BATCH_LAYER_IDS, batchingRequested, bucketKeyFor,
  batchModelMatrix, encodeBatchInput, parseBatchOutput, quadIndices,
} from '../app/js/render/section-batches.js';

const root = new URL('../', import.meta.url).pathname;
const mc = root + 'app/assets/minecraft/';
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;

// ---------------------------------------------------------------- pure data
check('batching requested by default', batchingRequested({}) === true);
check('batching off via ?batch=off', batchingRequested({ location: { search: '?batch=off' } }) === false);
check('batching off via ?batch=0', batchingRequested({ location: { search: '?x=1&batch=0' } }) === false);
check('batching off via MC_SECTION_BATCH=false', batchingRequested({ MC_SECTION_BATCH: false }) === false);
check('bucket key groups 3x3x3', bucketKeyFor('solid', false, 2, 0, 2) === bucketKeyFor('solid', false, 0, 0, 0)
  && bucketKeyFor('solid', false, 3, 0, 0) !== bucketKeyFor('solid', false, 2, 0, 0)
  && bucketKeyFor('solid', true, 0, 0, 0) !== bucketKeyFor('solid', false, 0, 0, 0));

const qi = quadIndices(2);
check('quadIndices', qi.length === 12 && qi.join(',') === '0,1,2,0,2,3,4,5,6,4,6,7');
check('batch layer ids', BATCH_LAYER_IDS.solid === 0 && BATCH_LAYER_IDS.cutoutMipped === 1
  && BATCH_LAYER_IDS.cutout === 2 && BATCH_LAYER_IDS.translucent === 3);
check('batch axis', BATCH_AXIS === 3);

const ident = batchModelMatrix(2048, [0, 0, 0]);
let identOk = true;
for (let i = 0; i < 16; i++) if (ident[i] !== (i % 5 === 0 ? 1 : 0)) identOk = false;
check('batchModelMatrix identity at 2048/origin 0', identOk, Array.from(ident).join(','));

const bm = batchModelMatrix(1024, [32, -64, 16]);
let mmOk = true;
for (const q of [0, 1234, 32768, 65535]) {
  const got = [bm[0] * (q / 2048 - 8) + bm[12], bm[5] * (q / 2048 - 8) + bm[13], bm[10] * (q / 2048 - 8) + bm[14]];
  const want = [32 + q / 1024 - 8, -64 + q / 1024 - 8, 16 + q / 1024 - 8];
  for (let k = 0; k < 3; k++) if (!near(got[k], want[k], 2e-3)) mmOk = false;
}
check('batchModelMatrix decodes coarser scale + negative origin', mmOk);

// Synthetic output blob: header + one empty-vertex batch then truncated parse.
{
  const out = new Uint8Array(4 + 36);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 1, true);
  dv.setUint32(4 + 0, 0, true); dv.setUint32(4 + 4, 1, true);
  dv.setUint32(4 + 24, 2, true); dv.setUint32(4 + 32, 0, true);
  const parsed = parseBatchOutput(out);
  check('parseBatchOutput synthetic header', parsed.length === 1 && parsed[0].lod === true && parsed[0].sectionCount === 2);
  let threw = false;
  try { parseBatchOutput(out.subarray(0, out.length - 2)); } catch { threw = true; }
  check('parseBatchOutput rejects truncated blob', threw);
}

// ---------------------------------------------------------------- real 26.3 world
const blockstates = {};
for (const f of fs.readdirSync(mc + 'blockstates')) {
  if (f.endsWith('.json')) blockstates[f.slice(0, -5)] = readJson(mc + 'blockstates/' + f);
}
const models = {};
for (const sub of ['block', 'item']) {
  for (const f of fs.readdirSync(mc + 'models/' + sub)) {
    if (f.endsWith('.json')) models[sub + '/' + f.slice(0, -5)] = readJson(mc + 'models/' + sub + '/' + f);
  }
}
const textures = [];
const mcmeta = {};
for (const f of fs.readdirSync(mc + 'textures/block')) {
  if (!f.endsWith('.png')) continue;
  const name = 'block/' + f.slice(0, -4);
  textures.push({ name, image: decodePng(fs.readFileSync(mc + 'textures/block/' + f)) });
  try { mcmeta[name] = readJson(mc + 'textures/block/' + f + '.mcmeta'); } catch {}
}
const atlas = new Atlas();
atlas.build(textures, mcmeta);
const store = new ModelStore(models, blockstates, atlas);
initBlocks263(readJson(root + 'app/data/mc263-blocks.json'));
initShapes263(readJson(root + 'app/data/mc263-shapes.json'));
initRender263(readJson(root + 'app/data/mc263-render.json'));
initBiomes263(readJson(root + 'app/data/mc263-biomes.json'));
const grassPng = decodePng(fs.readFileSync(mc + 'textures/colormap/grass.png'));
const foliagePng = decodePng(fs.readFileSync(mc + 'textures/colormap/foliage.png'));
initTint263(grassPng.data, foliagePng.data);
const mesher = new Mesher263(store, readJson(root + 'app/data/mc263-states.json'));

const wasmBytes = fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm');
const inst = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {});
const E = inst.exports;
const wasm = new WasmSection263(E, E.memory, mesher, {
  grassPixels: grassPng.data, foliagePixels: foliagePng.data,
});
check('Rust section builder instantiates', wasm.ok, wasm.error || '');
check('batch exports present', wasm.batchSupported && typeof E.k_section_batch_build === 'function');

const stone = defaultState263('stone');
const glass = defaultState263('glass');
const water = defaultState263('water');
const grassPlant = defaultState263('short_grass');
check('needed 26.3 states exist', [stone, glass, water, grassPlant].every((s) => s !== undefined));

const world = new World263();
for (let cx = 0; cx < 3; cx++) for (let cz = 0; cz < 3; cz++) {
  const c = new Chunk263(cx, cz);
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    for (let y = 0; y < 2; y++) c.setState(x, MIN_Y + y, z, stone);
    if (x % 8 === 0 && z % 8 === 0) c.setState(x, MIN_Y + 2, z, glass);
    if (x === 4 && z === 4) c.setState(x, MIN_Y + 2, z, grassPlant);
    c.setState(x, MIN_Y + 3, z, water);
  }
  world.setChunk(c);
}

const sections = [];
for (let cx = 0; cx < 3; cx++) for (let cz = 0; cz < 3; cz++) {
  const sl = buildSlice263(world, cx, 0, cz);
  let res = null;
  try { res = wasm.build(mesher, new SliceWorld263(sl), cx, 0, cz, false); }
  catch (e) { check(`section ${cx},0,${cz} builds`, false, String(e && e.stack || e)); }
  if (!res) { check(`section ${cx},0,${cz} result`, false, 'null'); continue; }
  check(`section ${cx},0,${cz} has solid/cutout/translucent`,
    res.solid.length > 0 && res.cutout.length > 0 && res.translucent.length > 0,
    `bytes ${res.solid.length}/${res.cutout.length}/${res.translucent.length}`);
  sections.push({ cx, sy: 0, cz, key: String(sectionKey(cx, 0, cz)), res });
}
check('9 sections built', sections.length === 9);

const BYTES_PER_VERTEX = 20;
const originOf = (s) => [s.cx * 16, s.sy * 16 + MIN_Y, s.cz * 16];
function layerSources(name, layerId) {
  return sections.map((s) => {
    const vertices = s.res[name];
    return {
      origin: originOf(s), layer: layerId, lod: false, vertices,
      indices: quadIndices(vertices.length / (BYTES_PER_VERTEX * 4)),
    };
  });
}
const readU16 = (bytes, off) => bytes[off] | (bytes[off + 1] << 8);
function decodeVertex(bytes, off, origin, scale) {
  return [
    origin[0] + readU16(bytes, off + 0) / scale - 8,
    origin[1] + readU16(bytes, off + 2) / scale - 8,
    origin[2] + readU16(bytes, off + 4) / scale - 8,
  ];
}
const restSig = (bytes, off) => Array.from(bytes.subarray(off + 6, off + 20)).join(',');

// Every batch vertex must match a distinct source vertex on position (within
// the 1/1024 grid rounding) and all 14 non-position bytes exactly.
function verticesMatch(src, batches) {
  const grid = new Map();
  let totalSrc = 0;
  for (const m of src) {
    const v = m.vertices, n = v.length / BYTES_PER_VERTEX;
    for (let i = 0; i < n; i++) {
      const off = i * BYTES_PER_VERTEX;
      const p = decodeVertex(v, off, m.origin, 2048);
      const cell = `${Math.floor(p[0])},${Math.floor(p[1])},${Math.floor(p[2])}`;
      let a = grid.get(cell);
      if (!a) { a = []; grid.set(cell, a); }
      a.push({ p, sig: restSig(v, off), used: false });
      totalSrc++;
    }
  }
  let totalBatch = 0, unmatched = 0, badRest = 0;
  for (const b of batches) {
    const v = b.vertices, n = v.length / BYTES_PER_VERTEX;
    for (let i = 0; i < n; i++) {
      totalBatch++;
      const off = i * BYTES_PER_VERTEX;
      const p = decodeVertex(v, off, b.origin, b.posScale);
      const sig = restSig(v, off);
      const bx = Math.floor(p[0]), by = Math.floor(p[1]), bz = Math.floor(p[2]);
      let found = null, positionMatch = false;
      for (let dx = -1; dx <= 1 && !found; dx++) for (let dy = -1; dy <= 1 && !found; dy++) for (let dz = -1; dz <= 1 && !found; dz++) {
        const arr = grid.get(`${bx + dx},${by + dy},${bz + dz}`);
        if (!arr) continue;
        for (const c of arr) {
          if (c.used) continue;
          if (Math.abs(c.p[0] - p[0]) <= 0.0011 && Math.abs(c.p[1] - p[1]) <= 0.0011 && Math.abs(c.p[2] - p[2]) <= 0.0011) {
            positionMatch = true;
            if (c.sig === sig) { found = c; break; }
          }
        }
      }
      if (!found) { unmatched++; if (positionMatch) badRest++; }
      else found.used = true;
    }
  }
  return { totalSrc, totalBatch, unmatched, badRest };
}

const builtBlobs = {};
for (const [name, layerId] of [['solid', 0], ['cutout', 2]]) {
  const src = layerSources(name, layerId);
  const srcVerts = src.reduce((a, m) => a + m.vertices.length / BYTES_PER_VERTEX, 0);
  const srcTris = src.reduce((a, m) => a + m.indices.length / 3, 0);
  check(`${name}: source sections non-empty`, src.every((m) => m.vertices.length > 0));
  const blob = encodeBatchInput(src, BATCH_AXIS, 262144);
  builtBlobs[name] = blob;
  const out = wasm.buildBatch(blob);
  check(`${name}: wasm buildBatch returns blob`, !!out);
  if (!out) continue;
  let batches;
  try { batches = parseBatchOutput(out); } catch (e) { check(`${name}: parse output`, false, String(e)); continue; }
  check(`${name}: one merged batch`, batches.length === 1, `got ${batches.length}`);
  const b = batches[0];
  check(`${name}: layer/lod preserved`, b && b.layer === layerId && b.lod === false && b.sectionCount === 9,
    b ? `layer ${b.layer} lod ${b.lod} sections ${b.sectionCount}` : 'none');
  check(`${name}: coarser 1/1024 grid`, b && b.posScale === 1024, b ? String(b.posScale) : 'none');
  check(`${name}: batch origin is world corner incl MIN_Y`, b && b.origin[0] === 0 && b.origin[1] === MIN_Y && b.origin[2] === 0,
    b ? b.origin.join(',') : 'none');
  const batchVerts = batches.reduce((a, x) => a + x.vertices.length / BYTES_PER_VERTEX, 0);
  const batchTris = batches.reduce((a, x) => a + x.indices.length / 3, 0);
  check(`${name}: vertex count preserved`, batchVerts === srcVerts, `${batchVerts} vs ${srcVerts}`);
  check(`${name}: triangle count preserved`, batchTris === srcTris, `${batchTris} vs ${srcTris}`);
  let idxOk = true;
  for (const x of batches) {
    const n = x.vertices.length / BYTES_PER_VERTEX;
    if (x.indices.length % 3 !== 0) idxOk = false;
    for (let i = 0; i < x.indices.length; i++) if (x.indices[i] >= n) idxOk = false;
  }
  check(`${name}: indices valid`, idxOk);
  const vm = verticesMatch(src, batches);
  check(`${name}: every vertex preserved (position within 1/1024, bytes exact)`,
    vm.totalBatch === vm.totalSrc && vm.unmatched === 0 && vm.badRest === 0,
    `src ${vm.totalSrc} batch ${vm.totalBatch} unmatched ${vm.unmatched} rest-mismatch ${vm.badRest}`);
  const matrix = batchModelMatrix(b.posScale, b.origin);
  check(`${name}: model matrix matches origin/scale`, near(matrix[0], 2) && near(matrix[12], 8) && near(matrix[13], -56) && near(matrix[14], 8),
    Array.from(matrix).join(','));
  let threw = false;
  try { parseBatchOutput(out.subarray(0, out.length - 3)); } catch { threw = true; }
  check(`${name}: truncated reply rejected`, threw);
}

// ---------------------------------------------------------------- renderer wiring
let clock = 1000;
setPlatform({ width: 800, height: 600, now: () => clock, cpuCount: 1 });
delete globalThis.MC_SECTION_BATCH;

function makeDevice() {
  let next = 1;
  const dev = {
    draws: [], created: 0, terrainCreated: 0, destroyed: 0,
    createMesh(format, vertices, opts = {}) {
      const byteStride = format === FORMAT.terrain ? 20 : 36;
      const vertexCount = Math.floor((vertices?.byteLength || 0) / byteStride);
      const mesh = {
        id: next++, format, vertexCount, byteLength: vertices?.byteLength || 0,
        quads: !!opts.quads, indices: opts.indices || null,
        indexCount: opts.indices ? opts.indices.length : (opts.quads ? (vertexCount / 4) * 6 : 0),
        dynamic: !!opts.dynamic,
      };
      dev.created++;
      if (format === FORMAT.terrain) dev.terrainCreated++;
      return mesh;
    },
    updateMesh(mesh, vertices, opts = {}) {
      mesh.byteLength = vertices?.byteLength || 0;
      if (opts.indices) mesh.indexCount = opts.indices.length;
    },
    destroyMesh(mesh) { if (mesh) { mesh.destroyed = true; dev.destroyed++; } },
    draw(dd) { dev.draws.push(dd); },
    beginFrame() {}, clearDepth() {}, setGlobals() {},
    createTexture() { return {}; }, updateTexture() {}, destroyTexture() {}, createRenderTarget() { return {}; },
  };
  return dev;
}
const stubAssets = { atlasTexture: { id: 'atlas' }, texture: () => null, translate: (k) => k, version: 1 };
function makeRenderer() {
  const dev = makeDevice();
  const r = new Renderer(dev, stubAssets);
  r.drawEntities = () => {};
  r.env = { sky: [0, 0, 0], skyVisible: false, cloudsVisible: false };
  return { r, dev };
}
function registerSections(r) {
  for (const s of sections) {
    r.setSectionMesh(s.cx, s.sy, s.cz, {
      solid: s.res.solid, cutout: s.res.cutout, translucent: s.res.translucent,
      vis: s.res.vis, lod: false,
    });
  }
}
function visibleFrom(r) {
  const solid = [], trans = [];
  for (const sec of r.sections.values()) {
    if (sec.solid || sec.cutout) solid.push(sec);
    if (sec.translucent) trans.push(sec);
  }
  return { count: r.sections.size, solid, trans };
}
function renderFrame(r, vis) {
  r.visibleList = vis;
  r.render();
}
function classify(r, dev, vis) {
  const opaque = new Set();
  for (const sec of vis.solid) { if (sec.solid) opaque.add(sec.solid); if (sec.cutout) opaque.add(sec.cutout); }
  const trans = new Set(vis.trans.map((sec) => sec.translucent));
  const terrain = dev.draws.filter((dd) => dd.pipeline === 'terrain');
  return {
    terrain,
    batch: terrain.filter((dd) => !opaque.has(dd.mesh) && !trans.has(dd.mesh)),
    opaqueFallback: terrain.filter((dd) => opaque.has(dd.mesh)),
    translucent: terrain.filter((dd) => trans.has(dd.mesh)),
  };
}

{
  const { r, dev } = makeRenderer();
  registerSections(r);
  check('renderer created 27 terrain section meshes', dev.terrainCreated === 27, String(dev.terrainCreated));
  const vis = visibleFrom(r);
  check('visible lists 9 opaque + 9 translucent sections', vis.solid.length === 9 && vis.trans.length === 9);

  // Synchronous worker reply: both buckets requested, built and drawn in one frame.
  let posts = 0, batchReplies = 0;
  r.batchPool = {
    postMessage(msg) {
      posts++;
      if (msg.type !== 'batch') return;
      const out = wasm.buildBatch(msg.blob);
      batchReplies++;
      if (!out) r.failBatch(msg.id); else r.acceptBatch(msg.id, out);
    },
  };
  dev.draws.length = 0;
  renderFrame(r, vis);
  const c1 = classify(r, dev, vis);
  check('sync pool got 2 batch requests (solid + cutout)', posts === 2 && batchReplies === 2, `posts ${posts} replies ${batchReplies}`);
  check('batch cache has 2 ready buckets', r.batches.enabled && r.batches.stats().ready === 2, JSON.stringify(r.batches.stats()));
  check('batched frame draws 2 merged batches', c1.batch.length === 2, String(c1.batch.length));
  check('batched frame draws no per-section opaque fallback', c1.opaqueFallback.length === 0, String(c1.opaqueFallback.length));
  check('translucent still drawn per-section (9)', c1.translucent.length === 9, String(c1.translucent.length));
  check('batch draws carry indexed meshes', c1.batch.every((dd) => dd.mesh.indexCount > 0 && dd.mesh.indices));
  check('batch draws use batch model matrices',
    c1.batch.every((dd) => near(dd.model[0], 2) && near(dd.model[13], -56) && near(dd.model[12], 8) && near(dd.model[14], 8)));
  check('batch upload added 2 GPU meshes', dev.terrainCreated === 29, String(dev.terrainCreated));

  // Rebuild one section: both buckets invalidate, old batch meshes are freed.
  dev.draws.length = 0;
  const beforeDestroyed = dev.destroyed;
  const s = sections[4];
  r.setSectionMesh(s.cx, s.sy, s.cz, {
    solid: s.res.solid, cutout: s.res.cutout, translucent: s.res.translucent, vis: s.res.vis, lod: false,
  });
  check('section update invalidates both buckets', r.batches.stats().ready === 0 && r.batches.stats().buckets === 2,
    JSON.stringify(r.batches.stats()));
  check('section update destroys old batch + section meshes', dev.destroyed >= beforeDestroyed + 5,
    `${dev.destroyed - beforeDestroyed}`);

  // Async worker: frame falls back to 9+9 section draws while merges are in flight.
  const pending = [];
  r.batchPool = { postMessage(msg) { if (msg.type === 'batch') pending.push(msg); } };
  const vis2 = visibleFrom(r);
  dev.draws.length = 0;
  renderFrame(r, vis2);
  const c2 = classify(r, dev, vis2);
  check('in-flight frame falls back to 18 per-section opaque draws', c2.opaqueFallback.length === 18 && c2.batch.length === 0,
    `fallback ${c2.opaqueFallback.length} batch ${c2.batch.length}`);
  check('in-flight frame queued 2 merges', pending.length === 2, String(pending.length));
  for (const msg of pending) {
    const out = wasm.buildBatch(msg.blob);
    r.acceptBatch(msg.id, out);
  }
  check('accepted merges ready', r.batches.stats().ready === 2);
  dev.draws.length = 0;
  renderFrame(r, vis2);
  const c3 = classify(r, dev, vis2);
  check('next frame uses merged batches again', c3.batch.length === 2 && c3.opaqueFallback.length === 0,
    `batch ${c3.batch.length} fallback ${c3.opaqueFallback.length}`);
}

{
  // No pool: pure per-section fallback, no batching requests and no batch uploads.
  const { r, dev } = makeRenderer();
  registerSections(r);
  const vis = visibleFrom(r);
  dev.draws.length = 0;
  renderFrame(r, vis);
  const c = classify(r, dev, vis);
  check('no pool: 18 per-section opaque draws', c.opaqueFallback.length === 18 && c.batch.length === 0,
    `fallback ${c.opaqueFallback.length} batch ${c.batch.length}`);
  check('no pool: no batch meshes uploaded', dev.terrainCreated === 27, String(dev.terrainCreated));
  check('no pool: 9 translucent draws', c.translucent.length === 9, String(c.translucent.length));
}

{
  // Worker without the Rust batcher replies unsupported -> batching disables itself.
  const { r, dev } = makeRenderer();
  registerSections(r);
  const vis = visibleFrom(r);
  let posts = 0;
  r.batchPool = { postMessage(msg) { posts++; if (msg.type === 'batch') r.failBatch(msg.id, { unsupported: true }); } };
  dev.draws.length = 0;
  renderFrame(r, vis);
  const c = classify(r, dev, vis);
  check('unsupported reply disables batch cache', r.batches.enabled === false && r.batches.stats().buckets === 0);
  check('unsupported frame draws 18 per-section opaque', c.opaqueFallback.length === 18 && c.batch.length === 0,
    `fallback ${c.opaqueFallback.length} batch ${c.batch.length}`);
  const postsAfter = posts;
  dev.draws.length = 0;
  renderFrame(r, vis);
  const c2 = classify(r, dev, vis);
  check('disabled batching stops further requests', posts === postsAfter && c2.opaqueFallback.length === 18,
    `posts ${posts}->${postsAfter} fallback ${c2.opaqueFallback.length}`);
}

// ---------------------------------------------------------------- worker protocol
{
  const replies = [];
  const svc = new MeshService((message, transfer) => replies.push({ message, transfer }));
  const blob = builtBlobs.solid;
  svc.wasmSection263 = { ok: true, batchSupported: true, buildBatch: (b) => wasm.buildBatch(b) };
  svc.handle({ type: 'batch', id: 7, blob });
  const rep = replies.pop();
  check('mesh worker batch reply', rep && rep.message.type === 'batch' && rep.message.id === 7
    && rep.message.blob instanceof Uint8Array, JSON.stringify(rep && { ...rep.message, blob: typeof rep.message.blob }));
  check('mesh worker transfers batch output buffer', rep && Array.isArray(rep.transfer)
    && rep.transfer.length === 1 && rep.transfer[0] === rep.message.blob.buffer);
  if (rep && rep.message.blob) {
    let parsed = null;
    try { parsed = parseBatchOutput(rep.message.blob); } catch {}
    check('mesh worker output parses', parsed && parsed.length === 1 && parsed[0].sectionCount === 9);
  }
  svc.wasmSection263 = null;
  svc.handle({ type: 'batch', id: 8, blob });
  check('mesh worker unsupported reply', replies[0]?.message.type === 'batch' && replies[0].message.id === 8 && replies[0].message.unsupported === true);
  replies.length = 0;
  svc.wasmSection263 = { ok: true, batchSupported: true, buildBatch: () => null };
  svc.handle({ type: 'batch', id: 9, blob });
  check('mesh worker failed reply on null output', replies[0]?.message.id === 9 && replies[0].message.failed === true);
  replies.length = 0;
  svc.wasmSection263 = { ok: true, batchSupported: true, buildBatch: () => { throw new Error('boom'); } };
  let threw = false;
  try { svc.handle({ type: 'batch', id: 10, blob }); } catch { threw = true; }
  check('mesh worker catches build error', !threw && replies[0]?.message.id === 10 && replies[0].message.failed === true);
}

console.log(`section-batch263: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures) console.error('FAIL ' + f); process.exit(1); }
