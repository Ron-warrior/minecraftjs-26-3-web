// Focused gate for the live native 26.3 Nether and End dimensions.
//
// Checks:
//   1. bridge raw hashes match the nether/end snapshots (seed 42, chunk 0,0);
//   2. native terrain uses the 26.3 height (dimension height 256, min_y 0;
//      End noise/material fills the full y 0..255 with exact vanilla 26.3
//      outer islands and End biomes; Nether logical/noise height 128 fills
//      y 0..127), native 26.3 states in sections263 and legacy cells in sections;
//   3. Nether structures2 starts/placement and the legacy fortress fallback;
//   4. End overlays (exit fountain/portal, entry platform, pillars) and End
//      city blocks above y=127 (sections 12..19);
//   5. worker native Nether/End paths and ?nether=js / ?end=js flags;
//   6. server genStats nether/end Rust vs JS counts (no double counting);
//   7. block placing/breaking on native Nether/End chunks (y 0..255 bounds);
//   8. legacy saved Nether/End chunks still restore without regeneration,
//      including resuming directly in the Nether or End;
//   9. Nether/End plans survive Overworld structures26/terrain26/convert runs.
// Run: node tests/test-nether-end263.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
let fails = 0, checks = 0;
const ok = (cond, msg) => {
  checks++;
  if (cond) console.log('ok   ' + msg);
  else { console.error('FAIL ' + msg); fails++; }
};

// The native Nether/End stages exist only in the Rust wasm core. Load those
// bytes explicitly (the browser worker gets the same bytes in its header).
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();
if (!api || api.impl !== 'wasm') {
  console.error('FAIL wasm core did not load (' + (api && api.impl) + ')');
  process.exit(1);
}
ok(api.impl === 'wasm', 'wasm core loaded with nether26/end26 exports');

const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const snapN = load('rustcore/tools/snapshots/nether.json');
const snapE = load('rustcore/tools/snapshots/end.json');
const tables2 = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));

const shared = await import('../app/js/modules/shared.js');
shared.initBlocks263(blocks263);
shared.initBiomes263(biomes263);
const { defaultState263, stateWith263 } = shared;
const {
  readRegion, readNbt, plain, inflate, decodeBase64, initCodecWasm, codecWasmStats,
} = shared;
const { buildStateTable, createGenerator263Adapter } = await import('../app/js/local/gen263.js');
const {
  createNether263Generator, createEnd263Generator, DIM_MIN_Y, DIM_HEIGHT,
} = await import('../app/js/local/vanilla26/nether-end-wasm263.js');
const { LocalServer } = await import('../app/js/local/server.js');
const { FakeConn } = await import('../app/js/local/transport.js');
import { blockForState } from '../app/js/world/blocks263.js';
const { createNetherGenerator } = await import('../app/js/local/nethergen.js');
const { createEndGenerator } = await import('../app/js/local/endergen.js');

const stateTable = buildStateTable(blocks263, blocks18).table;
const air = defaultState263('air');
const netherrack = defaultState263('netherrack');
const bricks = defaultState263('nether_bricks');
const endStone = defaultState263('end_stone');
const obsidian = defaultState263('obsidian');
const bedrock = defaultState263('bedrock');
const endPortal = defaultState263('end_portal');
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

const rawHashes = (raw) => ({
  blockHash: sha256(new Uint8Array(raw.blocks.buffer, raw.blocks.byteOffset, raw.blocks.byteLength)),
  biomeHash: sha256(new Uint8Array(raw.biomes.buffer, raw.biomes.byteOffset, raw.biomes.byteLength)),
});

function nonEmptySections(secs) {
  const out = [];
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    if (!s) continue;
    for (let j = 0; j < 4096; j++) if (s[j]) { out.push(i); break; }
  }
  return out;
}
function nativeAt(secs, wx, wy, wz) {
  if (wy < -64 || wy > 319) return 0;
  const sec = (wy + 64) >> 4;
  const s = secs && secs[sec];
  if (!s) return 0;
  return s[(((wy + 64) & 15) << 8) | ((wz & 15) << 4) | (wx & 15)] | 0;
}
function legacyAt(secs, wx, wy, wz) {
  if (wy < -64 || wy > 319) return 0;
  const sec = (wy + 64) >> 4;
  const s = secs && secs[sec];
  if (!s) return 0;
  return s[(((wy + 64) & 15) << 8) | ((wz & 15) << 4) | (wx & 15)] | 0;
}
function countState(secs, state) {
  let n = 0;
  for (const s of secs || []) {
    if (!s) continue;
    for (let i = 0; i < s.length; i++) if (s[i] === state) n++;
  }
  return n;
}
function maxY(secs) {
  let top = -1;
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    if (!s) continue;
    for (let j = 0; j < 4096; j++) if (s[j]) {
      const y = i * 16 - 64 + (j >> 8);
      if (y > top) top = y;
    }
  }
  return top;
}
function rawTop(raw, airState) {
  const ys = raw.blocks.length >> 8;
  for (let y = ys - 1; y >= 0; y--) {
    const base = y << 8;
    for (let col = 0; col < 256; col++) {
      const s = raw.blocks[base | col];
      if (s && s !== airState) return y;
    }
  }
  return -1;
}
const END_BIOME_IDS_ALLOWED = new Set([58, 18, 19, 45, 17]);
function sectionBytes(sec) {
  if (!sec) return Buffer.alloc(8192);
  if (ArrayBuffer.isView(sec)) return Buffer.from(sec.buffer, sec.byteOffset, sec.byteLength);
  return Buffer.from(new Uint16Array(sec).buffer);
}
function chunkBytes(sections, biomes) {
  const parts = [];
  for (let i = 0; i < 24; i++) parts.push(sectionBytes(sections && sections[i]));
  parts.push(biomes ? Buffer.from(biomes.buffer, biomes.byteOffset, biomes.byteLength) : Buffer.alloc(256));
  return Buffer.concat(parts);
}
function sameNativeSections(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== 24 || b.length !== 24) return false;
  for (let s = 0; s < 24; s++) {
    const x = a[s], y = b[s];
    if (!x !== !y) return false;
    if (!x) continue;
    if (x.length !== 4096 || y.length !== 4096) return false;
    for (let i = 0; i < 4096; i++) if (x[i] !== y[i]) return false;
  }
  return true;
}
function nativeSectionsFromNbt(nbt) {
  const list = nbt && nbt.Freebuff && nbt.Freebuff.sections263;
  if (!Array.isArray(list) || list.length !== 24) return null;
  const out = new Array(24).fill(null);
  let any = false;
  for (let i = 0; i < 24; i++) {
    const e = list[i];
    const bytes = e instanceof Uint8Array ? e : (e && e.value instanceof Uint8Array ? e.value : null);
    if (!bytes || bytes.length === 0) continue;
    if (bytes.length !== 8192) return null;
    const sec = new Uint16Array(4096);
    for (let j = 0; j < 4096; j++) sec[j] = bytes[j * 2] | (bytes[j * 2 + 1] << 8);
    out[i] = sec;
    any = true;
  }
  return any ? out : null;
}
function firstChunkNbt(regionB64) {
  const bytes = decodeBase64(regionB64);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let start = -1;
  for (let i = 0; i < 1024; i++) {
    const loc = dv.getUint32(i * 4);
    if (loc) { start = (loc >>> 8) * 4096; break; }
  }
  if (start < 0) throw new Error('region has no chunks');
  const len = dv.getUint32(start);
  const comp = bytes[start + 4];
  if (comp !== 2) throw new Error('unexpected chunk compression ' + comp);
  const nbtBytes = inflate(bytes.subarray(start + 5, start + 4 + len));
  return plain(readNbt(nbtBytes).value);
}
function paletteNames(nbt) {
  const out = new Set();
  for (const sec of nbt.sections || []) {
    const pal = (sec.block_states && sec.block_states.palette) || [];
    for (const p of pal) if (p && p.Name) out.add(p.Name);
  }
  return out;
}
function sectionYs(nbt) {
  return (nbt.sections || []).map((s) => s.Y | 0);
}
function nativeChunkForSave(sections263, sections, biomes, structures) {
  return {
    sections, sections263, biomes,
    structures: structures || { starts: {}, References: {} },
    fast: false,
  };
}

// ---- 1. direct bridge: raw snapshot + native height/states ----------------
ok(DIM_MIN_Y === 0 && DIM_HEIGHT === 256, '26.3 dimension height is 256 with min_y 0');

const ng = createNether263Generator({
  seed: '42', data, stateTable, structures: true,
  structures2: { tables: tables2, stateTable, biomes263 }, biomes263,
});
ok(ng.ready && !ng.info.error, 'native Nether bridge is ready (' + (ng.info.error || 'ok') + ')');
ok(ng.height === 256 && ng.minY === 0 && ng.logicalHeight === 128 && ng.terrainHeight === 128 &&
   ng.fillHeight === 128 && ng.info.fillHeight === 128,
  'Nether reports height 256, min_y 0, logical_height 128, noise/fill height 128');
const rawN = ng._rawFor(0, 0);
ok(rawN.blocks.length === 16 * 128 * 16 && rawN.biomes.length === 512,
  'Nether raw stage covers its full logical height 128 (512 biome cells)');
const hashN = rawHashes(rawN);
const snapN42 = snapN.chunks.find((c) => c.seed === 42 && c.cx === 0 && c.cz === 0);
ok(!!snapN42 && hashN.blockHash === snapN42.blockHash && hashN.biomeHash === snapN42.biomeHash,
  'Nether raw blocks/biomes for seed 42 (0,0) match nether.json snapshot');
const allowedN = new Set(['air', 'netherrack', 'lava', 'bedrock', 'basalt', 'blackstone', 'gravel',
  'soul_sand', 'soul_soil', 'warped_nylium', 'warped_wart_block', 'crimson_nylium', 'nether_wart_block']
  .map((n) => defaultState263(n)));
let badN = 0;
for (let i = 0; i < rawN.blocks.length; i++) if (!allowedN.has(rawN.blocks[i])) badN++;
ok(badN === 0, 'Nether raw stage returns only the 13 native Nether states');

const nc = ng.genChunk(0, 0);
const ncSecs = nonEmptySections(nc.sections263);
ok(Array.isArray(nc.sections263) && nc.sections263.length === 24,
  'native Nether output has 24 sections263 entries');
ok(ncSecs.length > 0 && ncSecs.every((i) => i >= 4 && i <= 11),
  'Nether native chunk terrain stays in sections 4..11 (y 0..127): [' + ncSecs.join(',') + ']');
ok(countState(nc.sections263, netherrack) > 0, 'Nether sections263 hold native netherrack state ' + netherrack);
ok(nc.sections === undefined && nc.stateFormat === 'mc263' && nc.biomes263 && nc.biomes263.length === 1536,
  'Nether output is native-only (no legacy 1.8 cell copy)');
ok(!!nc.structures && !!nc.structures.starts && !!nc.structures.starts['minecraft:fortress'],
  'Nether structures2 places a minecraft:fortress start on chunk (0,0)');
ok(countState(nc.sections263, bricks) > 0, 'Nether structures2 writes native nether_bricks on top');
ok(ng.structures2Chunk(0, 0).placed > 0 && ng.structures2Chunk(0, 0).blocks > 0,
  'Nether structures2 reports real placed chunks/blocks');

const fbOrigin = ng.fortressOriginFor(1, 0);
ok(!!fbOrigin, 'legacy Nether fortress lattice has an origin for (1,0)');
const fbCx = Math.floor(fbOrigin.ox / 16), fbCz = Math.floor(fbOrigin.oz / 16);
const ngJs = createNether263Generator({
  seed: '42', data, stateTable, structures: true, structures2: { js: true }, biomes263,
});
ok(ngJs.ready, 'native Nether bridge with structures2=js is ready');
const fb = ngJs.genChunk(fbCx, fbCz);
ok(!!fb.structures.starts['minecraft:fortress'], 'structures2=js keeps the legacy fortress fallback start');
ok(countState(fb.sections263, bricks) > 0, 'legacy fortress fallback writes native nether_bricks');
ok(nativeAt(fb.sections263, fbOrigin.ox, fbOrigin.deckY, fbOrigin.oz) === bricks,
  'legacy fortress fallback deck is native nether_bricks at (' + fbOrigin.ox + ',' + fbOrigin.deckY + ',' + fbOrigin.oz + ')');
ok(fb.sections === undefined && fb.stateFormat === 'mc263',
  'legacy fortress fallback output is also native-only');

// Legacy gameplay cells for the Nether-only blocks: spawner must be 1.8
// mob_spawner (52), not stone; nether_wart age 3 must keep meta 3.
const spawnerState = defaultState263('spawner');
const wart3State = stateWith263('nether_wart', { age: 3 });
{
  const fcx = Math.floor(fbOrigin.ox / 16), fcz = Math.floor(fbOrigin.oz / 16);
  let spawnerN = 0, wartN = 0;
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    const c = ngJs.genChunk(fcx + dx, fcz + dz);
    spawnerN += countState(c.sections263, spawnerState);
    wartN += countState(c.sections263, wart3State);
  }
  ok(spawnerN > 0, 'legacy fortress spawners keep native spawner states (' + spawnerN + ' checked)');
  ok(wartN > 0, 'legacy fortress nether_wart age 3 keeps its native state (' + wartN + ' checked)');
}

// ---- 2. direct bridge: End raw, overlays, End city above y=127 -------------
const eg = createEnd263Generator({
  seed: '42', data, stateTable, structures: true,
  structures2: { tables: tables2, stateTable, biomes263 }, biomes263,
});
ok(eg.ready && !eg.info.error, 'native End bridge is ready (' + (eg.info.error || 'ok') + ')');
ok(eg.height === 256 && eg.minY === 0 && eg.logicalHeight === 256 &&
   eg.terrainHeight === 256 && eg.fillHeight === 256,
  'End reports height 256, min_y 0, logical_height 256, noise/fill height 256');
ok(eg.info.version === 2 && eg.info.outerIslands === 'vanilla26.3' &&
   eg.info.biomeSource === 'vanilla26.3-erosion',
  'End bridge reports vanilla 26.3 outer islands and biome source');
const rawE = eg._rawFor(0, 0);
ok(rawE.blocks.length === 16 * 256 * 16 && rawE.biomes.length === 1024,
  'End raw stage fills height 256 (16*256*16 blocks, 1024 biome cells)');
{
  const top = rawTop(rawE, air);
  let highNonAir = 0;
  for (let y = 128; y < 256; y++) {
    for (let col = 0; col < 256; col++) {
      if (rawE.blocks[(y << 8) | col] !== air) highNonAir++;
    }
  }
  ok(top > 30 && top < 128 && highNonAir === 0,
    'End native terrain fills y 0..255 with air above the terrain (top y=' + top + ', y>=128 non-air=' + highNonAir + ')');
  ok(rawE.biomes.every((b) => b === 58),
    'End origin chunk selects the_end (58) across the full 256 height');
}
const hashE = rawHashes(rawE);
const snapE42 = snapE.chunks.find((c) => c.seed === 42 && c.cx === 0 && c.cz === 0);
ok(!!snapE42 && hashE.blockHash === snapE42.blockHash && hashE.biomeHash === snapE42.biomeHash,
  'End raw blocks/biomes for seed 42 (0,0) match end.json snapshot');
let badE = 0;
for (let i = 0; i < rawE.blocks.length; i++) if (rawE.blocks[i] !== air && rawE.blocks[i] !== endStone) badE++;
ok(badE === 0, 'End raw stage returns only native air and end_stone states');

// Poison the output buffers with 0xffff/0xff before a fresh chunk so an End
// stage that still filled only y 0..127 would leave stale cells behind.
{
  const D = api.mcrsMemory().buffer;
  const [bp, bmp] = eg._debug.extraPtrs;
  new Uint16Array(D, bp, 16 * 256 * 16).fill(0xffff);
  new Uint8Array(D, bmp, 1024).fill(0xff);
  const rawOuter = eg._rawFor(40, 50);
  let staleBlocks = 0, staleBiomes = 0, endStones = 0, badOuter = 0;
  for (let i = 0; i < rawOuter.blocks.length; i++) {
    const s = rawOuter.blocks[i];
    if (s === 0xffff) staleBlocks++;
    if (s === endStone) endStones++;
    else if (s !== air) badOuter++;
  }
  for (let i = 0; i < rawOuter.biomes.length; i++) if (rawOuter.biomes[i] === 0xff) staleBiomes++;
  ok(staleBlocks === 0, 'End native stage writes all y 0..255 blocks (not only y 0..127)');
  ok(staleBiomes === 0, 'End native stage writes all 1024 biome cells over the full height');
  ok(badOuter === 0 && endStones > 0,
    'End outer chunk returns end_stone and air only (' + endStones + ' end_stone)');
  const top = rawTop(rawOuter, air);
  ok(top >= 40 && top < 128, 'End outer island shape/height sits in the vanilla range (top y=' + top + ')');
  const outerBiomes = new Set();
  let badBiome = 0;
  for (const b of rawOuter.biomes) {
    outerBiomes.add(b);
    if (!END_BIOME_IDS_ALLOWED.has(b)) badBiome++;
  }
  ok(badBiome === 0 && [...outerBiomes].some((b) => b !== 58),
    'End outer chunk uses only vanilla End biome ids: [' + [...outerBiomes].sort((a, b) => a - b).join(',') + ']');
  ok(eg.biomeAtQuart(160, 0, 200) === rawOuter.biomes[0] &&
     eg.biomeAtQuart(160, 63, 200) === rawOuter.biomes[(63 * 4) * 4],
    'End biomeAtQuart covers the full 256 height (quart y 0..63)');
  ok(eg.biomeAtQuart(0, 0, 0) === 58 && eg.biomeAtQuart(3, 63, 3) === 58,
    'End origin quart cells select the_end from y=0 to y=255');
}

const ec = eg.genChunk(0, 0);
ok(ec.nativeBiomeCells.length === 1024 && ec.nativeBiomeCells.every((b) => b === 58),
  'End chunk exposes 1024 native biome cells over y 0..255');
{
  const ehc = eg.heightChunk(0, 0);
  ok(ehc.height === 256 && ehc.blocks.length === 16 * 256 * 16 && eg.columnTop(0, 0) > 30,
    'End heightChunk/columnTop cover the full 256 height');
}
ok(nativeAt(ec.sections263, 2, 64, 2) === endPortal, 'End exit fountain has native end_portal at (2,64,2)');
ok(nativeAt(ec.sections263, 2, 63, 2) === bedrock, 'End exit fountain has bedrock at y=63');
ok(nativeAt(ec.sections263, 1, 64, 2) === bedrock && nativeAt(ec.sections263, 2, 64, 1) === bedrock,
  'End exit fountain bedrock ring surrounds the portal at y=64');
ok(nonEmptySections(ec.sections263).every((i) => i >= 4 && i <= 19),
  'End origin chunk sections stay inside y 0..255 (4..19)');

ok(eg.pillars.length === 10, 'End keeps the 10 obsidian pillars');
const p0 = eg.pillars[0];
const pc = eg.genChunk(Math.floor(p0.x / 16), Math.floor(p0.z / 16));
ok(nativeAt(pc.sections263, p0.x, 62, p0.z) === obsidian,
  'End pillar at (' + p0.x + ',' + p0.z + ') is native obsidian');
ok(nonEmptySections(pc.sections263).every((i) => i >= 4 && i <= 19),
  'End pillar chunk sections stay inside y 0..255 (4..19)');

const ep = eg.genChunk(6, 0);
ok(nativeAt(ep.sections263, 100, 48, 0) === obsidian, 'End entry platform has obsidian at (100,48,0)');
ok(nativeAt(ep.sections263, 100, 49, 0) === air && nativeAt(ep.sections263, 100, 50, 0) === air &&
   nativeAt(ep.sections263, 100, 51, 0) === air, 'End entry platform has air above it (y 49..51)');

// Seed 42 End city chunk: vanilla 26.3 end_highlands terrain with a valid
// potential city (20/11, salt 10387313) reaching above y=127.
const city = eg.genChunk(-676, -280);
const citySecs = nonEmptySections(city.sections263);
ok(citySecs.some((i) => i >= 12 && i <= 19),
  'End city builds into sections 12..19 above the noise height: [' + citySecs.join(',') + ']');
ok(maxY(city.sections263) > 127 && maxY(city.sections263) <= 255,
  'End city reaches above y=127 (max y=' + maxY(city.sections263) + ')');
ok(eg.structures2Chunk(-676, -280).placed > 0 && eg.structures2Chunk(-676, -280).blocks > 0,
  'End structures2 places real End city blocks on (-676,-280)');
ok(city.sections === undefined && nonEmptySections(city.sections263).some((i) => i >= 12),
  'End city output is native-only with high blocks in sections263');

// The native dimension plans must not share memory with the Overworld Rust
// arenas (structures26/terrain26) or the convert scratch. Run a decorated
// Overworld chunk, then re-run fresh Nether/End raw chunks and compare them
// with the snapshots (chunk 17,0 was not cached before this point).
{
  const ow = createGenerator263Adapter({ seed: '42', data, blocks263, biomes263, blocks18, biomes18 });
  const oc = ow.genChunk(0, 0);
  ok(Array.isArray(oc.sections263) && nonEmptySections(oc.sections263).length > 0 && oc.sections === undefined,
    'Overworld decorated chunk runs native-only between the native dimension stages');
  const sn17 = snapN.chunks.find((c) => c.seed === 42 && c.cx === 17 && c.cz === 0);
  const se17 = snapE.chunks.find((c) => c.seed === 42 && c.cx === 17 && c.cz === 0);
  const hn17 = rawHashes(ng._rawFor(17, 0));
  const he17 = rawHashes(eg._rawFor(17, 0));
  ok(!!sn17 && hn17.blockHash === sn17.blockHash && hn17.biomeHash === sn17.biomeHash,
    'Nether raw snapshot still matches after Overworld structures26/terrain26/convert ran');
  ok(!!se17 && he17.blockHash === se17.blockHash && he17.biomeHash === se17.biomeHash,
    'End raw snapshot still matches after Overworld structures26/terrain26/convert ran');
}

// ---- 3. worker: native Nether/End, flags, wasmUsed -------------------------
let ready = null;
const wchunks = [];
globalThis.self = {
  postMessage: (m) => {
    if (m.type === 'ready') ready = m;
    else if (m.type === 'chunk') wchunks.push(m);
  },
};
await import('../app/js/local/gen263-worker.js');
const waitFor = async (pred, ms = 30000) => {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('worker timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
};
const workerInit = async (paths) => {
  ready = null; wchunks.length = 0;
  self.onmessage({ data: { type: 'init', seed: '42', data, blocks263, biomes263, blocks18, biomes18,
    structure2Tables: tables2, ...paths } });
  await waitFor(() => ready);
  ok(!!ready && !ready.error, 'worker init ready (' + (ready && ready.error) + ')');
};
const workerGen = async (cx, cz, dim, token) => {
  wchunks.length = 0;
  self.onmessage({ data: { type: 'gen', cx, cz, dim, token, fast: false } });
  await waitFor(() => wchunks.length > 0);
  const m = wchunks[wchunks.length - 1];
  ok(!m.error, 'worker chunk ' + dim + ':' + cx + ',' + cz + ' generated (' + (m.error || 'ok') + ')');
  return m;
};

await workerInit({ netherPath: 'auto', endPath: 'auto' });
ok(ready.wasm && ready.wasm.impl === 'wasm' && ready.wasm.nether === false && ready.wasm.end === false,
  'worker starts with Rust wasm and dim wasm flags false before any dim chunk');
const wn = await workerGen(0, 0, -1, 101);
ok(wn.dimPath === 'rust' && !wn.dimError, 'worker Nether uses the native rust path');
ok(wn.wasmUsed && wn.wasmUsed.nether === true && wn.wasmUsed.end === false,
  'worker reports wasmUsed.nether after a native Nether chunk');
ok(Array.isArray(wn.sections263) && wn.sections263.length === 24 &&
   nonEmptySections(wn.sections263).length > 0 &&
   nonEmptySections(wn.sections263).every((i) => i >= 4 && i <= 11),
  'worker posts native Nether sections263 in y 0..127 (sections 4..11)');
ok(wn.sections === undefined && wn.stateFormat === 'mc263' && wn.biomes263 instanceof Uint8Array && wn.minY === 0 && wn.height === 256,
  'worker posts native-only Nether fields (biomes263, minY, height)');
const we = await workerGen(6, 0, 1, 102);
ok(we.dimPath === 'rust' && !we.dimError, 'worker End uses the native rust path');
ok(we.wasmUsed && we.wasmUsed.end === true && we.wasmUsed.nether === false,
  'worker reports wasmUsed.end after a native End chunk');
ok(Array.isArray(we.sections263) && nonEmptySections(we.sections263).length > 0,
  'worker posts native End sections263');
ok(nativeAt(we.sections263, 100, 48, 0) === obsidian,
  'worker End native output keeps the entry platform overlay');

await workerInit({ netherPath: 'js', endPath: 'auto' });
const wjn = await workerGen(0, 0, -1, 103);
ok(wjn.dimPath === 'js' && wjn.dimError === 'js path selected',
  'worker netherPath=js selects the legacy Nether generator');
ok(!wjn.sections263 && Array.isArray(wjn.sections) && nonEmptySections(wjn.sections).length > 0,
  'worker JS Nether chunk has legacy cells and no native sections');
ok(!(wjn.wasmUsed && wjn.wasmUsed.nether), 'worker JS Nether did not report the native stage');
const wje = await workerGen(0, 0, 1, 104);
ok(wje.dimPath === 'rust' && wje.wasmUsed && wje.wasmUsed.end === true &&
   Array.isArray(wje.sections263) && nonEmptySections(wje.sections263).length > 0,
  'worker netherPath=js keeps the native End stage');

// ---- 4. server: paths, genStats counts, flags, edits -----------------------
function serverHarness(seed, href) {
  globalThis.location = { href };
  const s = Object.create(LocalServer.prototype);
  s.seed = String(seed);
  s.blocks = blocks18;
  s.generator = '263';
  s.dim = 0;
  s.tickN = 0;
  s.chunkVer = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.chunks = new Map();
  s.dimChunks = new Map();
  s.edits = new Map();
  s.fastKeys = new Set();
  s.disp = new Map();
  s.carts = new Map();
  s.nextEid = 1;
  s.mobs = null;
  s.genWorkers = [];
  s.sent = [];
  s.markDirty = () => {};
  s.send = (p) => s.sent.push(p);
  s.sendCmdbChunk = () => {};
  s.sendPotsChunk = () => {};
  s.sendBannersChunk = () => {};
  s.clientChunks = new Set();
  s.conn = new FakeConn();
  s.conn.on('packet', (p) => s.sent.push(p));
  const convertPath = /[?&]convert=js(?:&|$)/.test(String(href || '')) ? 'js' : undefined;
  const adapter = createGenerator263Adapter({ seed: s.seed, data, blocks263, biomes263, blocks18, biomes18, convertPath });
  s.gen263 = adapter;
  s.biomes263 = biomes263;
  s.blocks263 = blocks263;
  s.gen263Data = data;
  s.gen263Structure2Tables = tables2;
  s.gen263DimErrors = {};
  s.netherGen = null;
  s.endGen = null;
  s.gen = {
    seed: adapter.seed, kind: '263',
    biomeAt: (x, z) => adapter.biomeAt(x, z),
    heightAt: (x, z) => adapter.heightAt(x, z),
    genChunkBase: (cx, cz) => adapter.genChunkBase(cx, cz),
    genChunk: (cx, cz) => adapter.genChunkBase(cx, cz),
    genChunkExact: (cx, cz) => adapter.genChunk(cx, cz),
  };
  return s;
}
function enterDim(s, dim) {
  if (s.dim === dim) return;
  s.dimChunks.set(s.dim, s.chunks);
  if (!s.dimChunks.get(dim)) s.dimChunks.set(dim, new Map());
  s.chunks = s.dimChunks.get(dim);
  s._dimSwitch = true;
  s.dim = dim;
  s._dimSwitch = false;
}

// native Nether through the server
{
  const s = serverHarness('42', 'http://localhost/');
  enterDim(s, -1);
  const c = s.getChunk(0, 0);
  const stored = s.chunks.get('-1:0,0');
  const st = s.genStats();
  const wasm = st.wasm || {};
  ok(s.genFor(-1).dimPath === 'rust', 'server Nether generator selects rust by default');
  ok(Array.isArray(c.sections263) && c.sections263.length === 24 &&
     nonEmptySections(c.sections263).every((i) => i >= 4 && i <= 11) &&
     nonEmptySections(c.sections263).length > 0,
    'server stores native Nether sections263 in y 0..127');
  ok(!!stored && stored.sections263 === c.sections263 && !!stored.structures.starts['minecraft:fortress'],
    'server stores native Nether chunk and structures2 fortress start');
  ok(st.nether && st.nether.chunks === 1 && st.nether.rust === 1 && st.nether.js === 0 &&
     st.nether.path === 'auto' && st.nether.error === null,
    'genStats().nether counts 1 Rust / 0 JS with path auto: ' + JSON.stringify(st.nether));
  ok(st.nether.fillHeight === 128 && st.nether.terrainHeight === 128 && st.nether.logicalHeight === 128,
    'genStats().nether reports fill/terrain height 128 and logical height 128');
  ok(wasm.nether === true && !wasm.end, 'genStats().wasm.nether becomes true after native Nether');
  s.getChunk(0, 0);
  ok(s.genStats().nether.chunks === 1, 'repeat getChunk does not double-count Nether chunks');
  s.getChunk(1, 0);
  ok(s.genStats().nether.chunks === 2 && s.genStats().nether.rust === 2 && s.genStats().nether.js === 0,
    'genStats().nether counts each generated chunk once (2 Rust)');
  // block placing/breaking on a native chunk, including the top of y 0..255
  s.setBlock(5, 255, 5, 1 << 4);
  ok(s.getBlock(5, 255, 5) === (1 << 4), 'placing a block at y=255 in the Nether works');
  ok(Array.isArray(stored.sections263) && stored.secs === undefined &&
     blockForState(nativeAt(stored.sections263, 5, 255, 5))?.name === 'stone',
    'a local edit writes the native state in place and keeps the chunk native-only');
  s.setBlock(5, 255, 5, 0);
  ok(s.getBlock(5, 255, 5) === 0, 'breaking a block at y=255 in the Nether works');
  ok(s.setBlock(5, 256, 5, 1 << 4) === false && s.getBlock(5, 256, 5) === 0,
    'placing above the 26.3 Nether height (y=256) is rejected');
  ok(s.setBlock(5, -1, 5, 1 << 4) === false && s.getBlock(5, -1, 5) === 0,
    'placing below the 26.3 Nether height (y=-1) is rejected');
  ok(s.genStats().nether.chunks === 2 && s.genStats().nether.rust === 2,
    'editing a chunk does not change the real Nether counts');
}

// native End through the server
{
  const s = serverHarness('42', 'http://localhost/');
  enterDim(s, 1);
  const c0 = s.getChunk(0, 0);
  const entry = s.getChunk(6, 0);
  const city = s.getChunk(-676, -280);
  const st = s.genStats();
  const wasm = st.wasm || {};
  ok(s.genFor(1).dimPath === 'rust', 'server End generator selects rust by default');
  ok(nativeAt(c0.sections263, 2, 64, 2) === endPortal &&
     nativeAt(c0.sections263, 2, 63, 2) === bedrock,
    'server End chunk keeps the native exit portal and bedrock fountain');
  ok(nativeAt(entry.sections263, 100, 48, 0) === obsidian &&
     nativeAt(entry.sections263, 100, 49, 0) === air,
    'server End entry chunk keeps the native obsidian platform');
  ok(nonEmptySections(city.sections263).some((i) => i >= 12 && i <= 19) &&
     maxY(city.sections263) > 127 && maxY(city.sections263) <= 255,
    'server keeps End city sections above y=127 (max y=' + maxY(city.sections263) + ')');
  ok(city.sections263.length === 24 && nonEmptySections(entry.sections263).every((i) => i >= 4 && i <= 19),
    'server End chunks use the 24-section layout within y 0..255');
  ok(st.end && st.end.chunks === 3 && st.end.rust === 3 && st.end.js === 0 &&
     st.end.path === 'auto' && st.end.error === null,
    'genStats().end counts 3 Rust / 0 JS with path auto: ' + JSON.stringify(st.end));
  ok(st.end.terrainHeight === 256 && st.end.fillHeight === 256 &&
     st.end.vanillaBiomes === true && st.end.vanillaOuterIslands === true,
    'genStats().end reports full 256 fill and vanilla End outer islands/biomes');
  ok(wasm.end === true && !wasm.nether, 'genStats().wasm.end becomes true after native End');
  s.setBlock(100, 48, 0, 1 << 4);
  ok(s.getBlock(100, 48, 0) === (1 << 4), 'placing a block on the End entry platform works');
  s.setBlock(100, 48, 0, 0);
  ok(s.getBlock(100, 48, 0) === 0, 'breaking a block on the End entry platform works');
  ok(s.setBlock(100, 256, 0, 1 << 4) === false && s.setBlock(100, -1, 0, 1 << 4) === false,
    'End rejects edits outside its 26.3 height range y 0..255');
}

// ?nether=js and ?end=js, and the flags stay independent
{
  const s = serverHarness('42', 'http://localhost/?nether=js');
  enterDim(s, -1);
  const c = s.getChunk(0, 0);
  const st = s.genStats();
  const wasm = st.wasm || {};
  ok(s.genFor(-1).dimPath === 'js', '?nether=js selects the legacy Nether generator');
  ok(Array.isArray(c.sections263) && nonEmptySections(c.sections263).length > 0 && c.secs === undefined,
    '?nether=js Nether chunk is converted and stored native-only');
  ok(st.nether && st.nether.chunks === 1 && st.nether.rust === 0 && st.nether.js === 1 &&
     st.nether.path === 'js' && st.nether.error === 'js path selected',
    'genStats().nether truthfully counts 1 JS / 0 Rust under ?nether=js: ' + JSON.stringify(st.nether));
  ok(wasm.nether !== true, '?nether=js does not report wasm.nether');
}
{
  const s = serverHarness('42', 'http://localhost/?end=js');
  enterDim(s, 1);
  const c = s.getChunk(0, 0);
  const st = s.genStats();
  const wasm = st.wasm || {};
  ok(s.genFor(1).dimPath === 'js', '?end=js selects the legacy End generator');
  ok(Array.isArray(c.sections263) && nonEmptySections(c.sections263).length > 0 && c.secs === undefined,
    '?end=js End chunk is converted and stored native-only');
  ok(st.end && st.end.chunks === 1 && st.end.rust === 0 && st.end.js === 1 &&
     st.end.path === 'js' && st.end.error === 'js path selected',
    'genStats().end truthfully counts 1 JS / 0 Rust under ?end=js: ' + JSON.stringify(st.end));
  ok(wasm.end !== true, '?end=js does not report wasm.end');
}
{
  const s = serverHarness('42', 'http://localhost/?nether=js');
  enterDim(s, 1);
  const c = s.getChunk(0, 0);
  ok(s.genFor(1).dimPath === 'rust' && !!c.sections263 && nonEmptySections(c.sections263).length > 0,
    '?nether=js leaves the End on the native rust stage');
  const st = s.genStats();
  ok(st.end && st.end.rust === 1 && st.end.js === 0 && st.nether && st.nether.chunks === 0,
    '?nether=js genStats keeps End Rust count separate from Nether JS mode');
}
{
  const s = serverHarness('42', 'http://localhost/?end=js&structures2=js');
  enterDim(s, 1);
  const c = s.getChunk(0, 0);
  const st = s.genStats();
  ok(s.genFor(1).dimPath === 'js' && Array.isArray(c.sections263) && nonEmptySections(c.sections263).length > 0 && c.secs === undefined,
    '?end=js&structures2=js keeps the legacy End generator path (native stored)');
  ok(st.end && st.end.chunks === 1 && st.end.rust === 0 && st.end.js === 1 &&
     st.structures2 && st.structures2.end.chunks === 0,
    '?end=js&structures2=js reports JS End chunks and no native structures2 End chunks');
}

// ---- 5. legacy saved Nether/End chunks still load ---------------------------
{
  const oldNGen = createNetherGenerator('42', { structures: false });
  const oldEGen = createEndGenerator('42', { structures: false });
  const oldN = oldNGen.genChunk(0, 0);
  const oldE = oldEGen.genChunk(0, 0);
  ok(Array.isArray(oldN.sections) && !oldN.sections263 && Array.isArray(oldE.sections) && !oldE.sections263,
    'legacy JS generators make legacy-only Nether/End chunks');
  const old = serverHarness('42', 'http://localhost/');
  old.storeChunk(0, 0, -1, { sections: oldN.sections, biomes: oldN.biomes, structures: oldN.structures || { starts: {}, References: {} }, fast: false });
  old.storeChunk(0, 0, 1, { sections: oldE.sections, biomes: oldE.biomes, structures: oldE.structures || { starts: {}, References: {} }, fast: false });
  const saved = old.writeNbtSave({ name: 'LegacyNetherEnd', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {}, generator: '263' });
  ok(!!saved.regions && !!saved.regions['DIM-1/region/r.0.0.mca'] && !!saved.regions['DIM1/region/r.0.0.mca'],
    'legacy Nether/End chunks save under DIM-1 and DIM1 regions');
  const legacyNbtN = firstChunkNbt(saved.regions['DIM-1/region/r.0.0.mca']);
  const legacyNbtE = firstChunkNbt(saved.regions['DIM1/region/r.0.0.mca']);
  ok(legacyNbtN.yPos === 0 && legacyNbtE.yPos === 0 &&
     legacyNbtN.Freebuff && legacyNbtN.Freebuff.minY === 0 && legacyNbtN.Freebuff.height === 256 &&
     legacyNbtE.Freebuff && legacyNbtE.Freebuff.minY === 0 && legacyNbtE.Freebuff.height === 256 &&
     Array.isArray(legacyNbtN.Freebuff.sections263) && Array.isArray(legacyNbtE.Freebuff.sections263),
    'legacy generator chunks stored in a 26.3 world save as native sections263 + minY/height');
  const legacyDecN = readRegion(decodeBase64(saved.regions['DIM-1/region/r.0.0.mca']), -1);
  const legacyDecE = readRegion(decodeBase64(saved.regions['DIM1/region/r.0.0.mca']), 1);
  const fresh = serverHarness('42', 'http://localhost/');
  const restored = fresh.restoreNbtChunks(saved);
  ok(restored === 2, 'a 26.3 server restores 2 converted Nether/End chunks from the save (' + restored + ')');
  const backN = fresh.dimChunks.get(-1) && fresh.dimChunks.get(-1).get('-1:0,0');
  const backE = fresh.dimChunks.get(1) && fresh.dimChunks.get(1).get('1:0,0');
  ok(!!backN && !!backN.sections263 && backN.secs === undefined &&
     !!backE && !!backE.sections263 && backE.secs === undefined,
    'restored converted Nether/End chunks are native-only');
  ok(!!backN && sameNativeSections(backN.sections263, legacyDecN[0].sections263),
    'restored converted Nether chunk blocks/biomes match what was saved');
  ok(!!backE && sameNativeSections(backE.sections263, legacyDecE[0].sections263),
    'restored converted End chunk blocks/biomes match what was saved');
  // switch to the restored Nether and End maps: the saved chunks load in place
  fresh.dimChunks.set(0, fresh.chunks);
  fresh.chunks = fresh.dimChunks.get(-1);
  fresh._dimSwitch = true; fresh.dim = -1; fresh._dimSwitch = false;
  const gotN = fresh.getChunk(0, 0);
  ok(gotN === backN && !!gotN.sections263 && fresh.genStats().nether.chunks === 0,
    'converted Nether chunk loads without native regeneration (count stays 0)');
  fresh.chunks = fresh.dimChunks.get(1);
  fresh._dimSwitch = true; fresh.dim = 1; fresh._dimSwitch = false;
  const gotE = fresh.getChunk(0, 0);
  ok(gotE === backE && !!gotE.sections263 && fresh.genStats().end.chunks === 0,
    'converted End chunk loads without native regeneration (count stays 0)');

  // Resume directly in the Nether / End through loadSaved(): the restored
  // chunks must be in the active store, not stranded in dimChunks.
  for (const [dim, key] of [[-1, 'nether'], [1, 'end']]) {
    const r = serverHarness('42', 'http://localhost/');
    r.game = { heldSlot: 0, assets: { data: {} } };
    r.meta = {}; r.rules = {}; r.experiments = []; r.dataPacks = ['vanilla']; r.wb = {};
    r.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
    r.score = null; r.maps = null; r.health = 20; r.food = 20; r.sat = 5; r.effects = [];
    r.xpBar = 0; r.xpLevel = 0; r.xpTotal = 0; r.enderInv = new Array(27).fill(null);
    r.stats = {}; r.achs = new Set(); r.visited = new Set();
    r.mobs = { savedMobs: null };
    r.dimState = {}; r.returnPos = null; r.arrows = []; r.shots = new Map();
    r.drops = new Map(); r.pearls = new Map(); r.orbs = new Map();
    r.rsWeighted = new Set(); r.rsSens = new Set(); r.rsRails = new Set();
    r.rsHooks = new Set(); r.rsDetect = new Set();
    r._syncMeta = () => {}; r.restoreArrow = () => {};
    r.applyWorldDat = () => {}; r.syncSimQueues = () => {};
    r.unpackDimState = () => ({ carts: new Map(), arrows: [], savedMobs: [], savedDrops: [], savedPearls: [], savedOrbs: [] });
    const sv = { ...saved, dim, states: { [String(dim)]: {} } };
    r.loadSaved(sv);
    const active = r.chunks.get(dim + ':0,0');
    ok(r.dim === dim && r.chunks === r.dimChunks.get(dim) && !!active,
      'loadSaved resumes directly in ' + key + ' with its restored chunk in the active store');
    const got = r.getChunk(0, 0);
    ok(got === active && !!got.sections263 && got.secs === undefined && r.genStats()[key].chunks === 0,
      'resumed ' + key + ' native chunk loads without regeneration');
  }
}

// ---- 6. native Nether/End save + reload (26.3 sections263) ------------------
{
  const sav = serverHarness('42', 'http://localhost/');
  sav.storeChunk(0, 0, -1, nativeChunkForSave(nc.sections263, nc.sections, nc.biomes, nc.structures));
  sav.storeChunk(0, 0, 1, nativeChunkForSave(ec.sections263, ec.sections, ec.biomes, ec.structures));
  sav.storeChunk(-81, -36, 1, nativeChunkForSave(city.sections263, city.sections, city.biomes, city.structures));
  const saved = sav.writeNbtSave({
    name: 'NativeNetherEnd', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {}, generator: '263',
  });
  ok(!!saved.regions && !!saved.regions['DIM-1/region/r.0.0.mca'] &&
     !!saved.regions['DIM1/region/r.0.0.mca'] && !!saved.regions['DIM1/region/r.-3.-2.mca'],
    'native Nether/End chunks save under DIM-1 and DIM1 regions');
  ok(saved.savedChunks === 3, 'three native dimension chunks are written (' + saved.savedChunks + ')');

  const nbtN = firstChunkNbt(saved.regions['DIM-1/region/r.0.0.mca']);
  const nbtE = firstChunkNbt(saved.regions['DIM1/region/r.0.0.mca']);
  const nbtCity = firstChunkNbt(saved.regions['DIM1/region/r.-3.-2.mca']);
  ok(nbtN.yPos === 0 && nbtE.yPos === 0 && nbtCity.yPos === 0,
    'native Nether/End NBT uses yPos 0');
  ok(nbtN.Freebuff && nbtN.Freebuff.minY === 0 && nbtN.Freebuff.height === 256 &&
     nbtE.Freebuff && nbtE.Freebuff.minY === 0 && nbtE.Freebuff.height === 256,
    'native Nether/End NBT stores minY 0 and height 256 in Freebuff');
  ok(Array.isArray(nbtN.Freebuff.sections263) && nbtN.Freebuff.sections263.length === 24 &&
     nbtN.Freebuff.sections263.every((e) => e instanceof Uint8Array) &&
     nbtN.Freebuff.sections263.some((e) => e.length === 8192) &&
     nbtN.Freebuff.sections263.some((e) => e.length === 0),
    'native Nether NBT stores 24 Freebuff.sections263 byte arrays (8192 or empty)');
  ok(sameNativeSections(nativeSectionsFromNbt(nbtN), nc.sections263) &&
     sameNativeSections(nativeSectionsFromNbt(nbtE), ec.sections263) &&
     sameNativeSections(nativeSectionsFromNbt(nbtCity), city.sections263),
    'Freebuff.sections263 bytes match the source native Nether/End chunks');
  const ysN = sectionYs(nbtN), ysE = sectionYs(nbtE), ysCity = sectionYs(nbtCity);
  ok(ysN.length === 16 && ysN.every((y) => y >= 0 && y <= 15) &&
     ysE.length === 16 && ysE.every((y) => y >= 0 && y <= 15) &&
     ysCity.length === 16 && ysCity.every((y) => y >= 0 && y <= 15),
    'native Nether/End NBT section Y values cover only 0..15');
  const palN = paletteNames(nbtN), palE = paletteNames(nbtE), palCity = paletteNames(nbtCity);
  ok(palN.has('minecraft:netherrack') && palN.has('minecraft:nether_bricks'),
    'native Nether vanilla palette holds native block names');
  ok(palE.has('minecraft:end_stone') && palE.has('minecraft:end_portal') && palE.has('minecraft:bedrock'),
    'native End vanilla palette holds native block names');
  ok(palCity.has('minecraft:end_stone') && nbtCity.sections.some((s) => (s.Y | 0) >= 12),
    'native End city palette keeps native blocks in high sections');

  // Default decode path with the Rust wasm codec (CDEC v2 native tail).
  const savedLoc = globalThis.location;
  const savedCodecFlag = globalThis.__mcCodecPath;
  delete globalThis.__mcCodecPath;
  globalThis.location = { href: 'http://localhost/' };
  const wasm = await initCodecWasm(true);
  ok(!!wasm && codecWasmStats().ready && !codecWasmStats().forced,
    'codec wasm is ready for native Nether/End decode');
  const stats0 = codecWasmStats();
  const decN = readRegion(decodeBase64(saved.regions['DIM-1/region/r.0.0.mca']), -1);
  const decE = readRegion(decodeBase64(saved.regions['DIM1/region/r.0.0.mca']), 1);
  const decCity = readRegion(decodeBase64(saved.regions['DIM1/region/r.-3.-2.mca']), 1);
  const stats1 = codecWasmStats();
  ok(stats1.chunk.rust - stats0.chunk.rust >= 3,
    'native Nether/End reloads decode through the Rust CDEC v2 path (' + (stats1.chunk.rust - stats0.chunk.rust) + ' calls)');
  ok(decN.length === 1 && decN[0].dim === -1 && decN[0].minY === 0 && decN[0].height === 256 &&
     decN[0].stateFormat === 'mc263' && sameNativeSections(decN[0].sections263, nc.sections263),
    'default codec decode restores exact native Nether sections263/minY/height');
  ok(decN[0] && chunkBytes(decN[0].sections, decN[0].biomes).equals(chunkBytes(nc.sections, nc.biomes)),
    'default codec decode restores the Nether legacy cells and biomes');
  ok(decE.length === 1 && decE[0].dim === 1 && decE[0].minY === 0 && decE[0].height === 256 &&
     decE[0].stateFormat === 'mc263' && sameNativeSections(decE[0].sections263, ec.sections263) &&
     chunkBytes(decE[0].sections, decE[0].biomes).equals(chunkBytes(ec.sections, ec.biomes)),
    'default codec decode restores exact native End origin sections263/minY/height');
  ok(decCity.length === 1 && decCity[0].cx === -81 && decCity[0].cz === -36 &&
     decCity[0].minY === 0 && decCity[0].height === 256 &&
     sameNativeSections(decCity[0].sections263, city.sections263) &&
     chunkBytes(decCity[0].sections, decCity[0].biomes).equals(chunkBytes(city.sections, city.biomes)),
    'default codec decode restores exact native End city sections263/minY/height');

  // ?codec=js forced fallback must give the same native chunk data.
  globalThis.location = { href: 'http://localhost/?codec=js', search: '?codec=js' };
  delete globalThis.__mcCodecPath;
  ok(codecWasmStats().forced === true, '?codec=js marks the codec as forced to JS');
  const forcedRust0 = codecWasmStats().chunk.rust;
  const jsDecN = readRegion(decodeBase64(saved.regions['DIM-1/region/r.0.0.mca']), -1);
  const jsDecE = readRegion(decodeBase64(saved.regions['DIM1/region/r.0.0.mca']), 1);
  const jsDecCity = readRegion(decodeBase64(saved.regions['DIM1/region/r.-3.-2.mca']), 1);
  ok(codecWasmStats().chunk.rust === forcedRust0,
    '?codec=js does not call the Rust chunk decoder');
  ok(jsDecN.length === 1 && jsDecN[0].stateFormat === 'mc263' &&
     jsDecN[0].minY === 0 && jsDecN[0].height === 256 &&
     sameNativeSections(jsDecN[0].sections263, nc.sections263) &&
     chunkBytes(jsDecN[0].sections, jsDecN[0].biomes).equals(chunkBytes(nc.sections, nc.biomes)),
    '?codec=js JS decode restores the same native Nether chunk');
  ok(jsDecE.length === 1 && jsDecCity.length === 1 &&
     jsDecE[0].minY === 0 && jsDecE[0].height === 256 &&
     jsDecCity[0].minY === 0 && jsDecCity[0].height === 256 &&
     sameNativeSections(jsDecE[0].sections263, ec.sections263) &&
     sameNativeSections(jsDecCity[0].sections263, city.sections263) &&
     chunkBytes(jsDecE[0].sections, jsDecE[0].biomes).equals(chunkBytes(ec.sections, ec.biomes)) &&
     chunkBytes(jsDecCity[0].sections, jsDecCity[0].biomes).equals(chunkBytes(city.sections, city.biomes)),
    '?codec=js JS decode restores the same native End chunks');
  globalThis.location = savedLoc;
  if (savedCodecFlag !== undefined) globalThis.__mcCodecPath = savedCodecFlag;
  else delete globalThis.__mcCodecPath;

  // Restore into a fresh server: chunks come back with sections263 and legacy cells.
  const fresh = serverHarness('42', 'http://localhost/');
  const restored = fresh.restoreNbtChunks(saved);
  ok(restored === 3, 'a fresh server restores the 3 native Nether/End chunks (' + restored + ')');
  const backN = fresh.dimChunks.get(-1) && fresh.dimChunks.get(-1).get('-1:0,0');
  const backE = fresh.dimChunks.get(1) && fresh.dimChunks.get(1).get('1:0,0');
  const backCity = fresh.dimChunks.get(1) && fresh.dimChunks.get(1).get('1:-81,-36');
  ok(!!backN && backN.d === -1 && backN.minY === 0 && backN.height === 256 &&
     sameNativeSections(backN.sections263, nc.sections263) &&
     chunkBytes(backN.secs, backN.biomes).equals(chunkBytes(nc.sections, nc.biomes)),
    'restored Nether region chunk keeps sections263, height, legacy cells and biomes');
  ok(!!backE && backE.d === 1 && backE.minY === 0 && backE.height === 256 &&
     sameNativeSections(backE.sections263, ec.sections263) &&
     chunkBytes(backE.secs, backE.biomes).equals(chunkBytes(ec.sections, ec.biomes)),
    'restored End origin chunk keeps sections263, height, legacy cells and biomes');
  ok(!!backCity && backCity.d === 1 && backCity.minY === 0 && backCity.height === 256 &&
     sameNativeSections(backCity.sections263, city.sections263) &&
     chunkBytes(backCity.secs, backCity.biomes).equals(chunkBytes(city.sections, city.biomes)),
    'restored End city chunk keeps sections263, height, legacy cells and biomes');

  // Save the restored chunks again and reload a second time.
  const saved2 = fresh.writeNbtSave({
    name: 'NativeNetherEndRound2', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {}, generator: '263',
  });
  ok(saved2.savedChunks === 3 && !!saved2.regions['DIM-1/region/r.0.0.mca'] &&
     !!saved2.regions['DIM1/region/r.0.0.mca'] && !!saved2.regions['DIM1/region/r.-3.-2.mca'],
    'restored native chunks save again into the same 3 regions');
  const fresh2 = serverHarness('42', 'http://localhost/');
  const restored2 = fresh2.restoreNbtChunks(saved2);
  ok(restored2 === 3, 'a second fresh server restores 3 native chunks from the re-save (' + restored2 + ')');
  const backN2 = fresh2.dimChunks.get(-1) && fresh2.dimChunks.get(-1).get('-1:0,0');
  const backE2 = fresh2.dimChunks.get(1) && fresh2.dimChunks.get(1).get('1:0,0');
  const backCity2 = fresh2.dimChunks.get(1) && fresh2.dimChunks.get(1).get('1:-81,-36');
  ok(!!backN2 && sameNativeSections(backN2.sections263, nc.sections263) &&
     !!backE2 && sameNativeSections(backE2.sections263, ec.sections263) &&
     !!backCity2 && sameNativeSections(backCity2.sections263, city.sections263),
    'native sections263 survive a full second save/reload round trip');

  // Loading the restored chunks in the live dimension maps must not regenerate.
  fresh2.dimChunks.set(0, fresh2.chunks);
  fresh2.chunks = fresh2.dimChunks.get(-1);
  fresh2._dimSwitch = true; fresh2.dim = -1; fresh2._dimSwitch = false;
  const gotN = fresh2.getChunk(0, 0);
  ok(gotN === backN2 && sameNativeSections(gotN.sections263, nc.sections263) &&
     fresh2.genStats().nether.chunks === 0,
    'restored native Nether chunk loads in place without regeneration');
  fresh2.dimChunks.set(-1, fresh2.chunks);
  fresh2.chunks = fresh2.dimChunks.get(1);
  fresh2._dimSwitch = true; fresh2.dim = 1; fresh2._dimSwitch = false;
  const gotE = fresh2.getChunk(0, 0);
  const gotCity = fresh2.getChunk(-81, -36);
  ok(gotE === backE2 && sameNativeSections(gotE.sections263, ec.sections263) &&
     gotCity === backCity2 && sameNativeSections(gotCity.sections263, city.sections263) &&
     fresh2.genStats().end.chunks === 0,
    'restored native End chunks load in place without regeneration');
}

// ---- 7. ?convert=js fallback and Overworld native save ---------------------
{
  const convAdapter = createGenerator263Adapter({
    seed: '42', data, blocks263, biomes263, blocks18, biomes18, convertPath: 'js',
  });
  ok(convAdapter.convertInfo && convAdapter.convertInfo.used === false &&
     convAdapter.convertInfo.error === 'js path selected',
    '?convert=js adapter selects the JS conversion path');
  const ow = convAdapter.genChunk(0, 0);
  ok(Array.isArray(ow.sections263) && ow.sections263.length === 24 &&
     nonEmptySections(ow.sections263).length > 0 && ow.sections === undefined && ow.stateFormat === 'mc263',
    '?convert=js Overworld chunk is native-only with sections263');

  const os = serverHarness('42', 'http://localhost/?convert=js');
  os.storeChunk(0, 0, 0, nativeChunkForSave(ow.sections263, ow.sections, ow.biomes, ow.structures));
  os.markChunkDirty('0:0,0');
  os.storeChunk(0, 0, -1, nativeChunkForSave(nc.sections263, nc.sections, nc.biomes, nc.structures));
  const owSaved = os.writeNbtSave({
    name: 'OverworldNativeJS', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {}, generator: '263',
  });
  ok(!!owSaved.regions['region/r.0.0.mca'] && !!owSaved.regions['DIM-1/region/r.0.0.mca'],
    '?convert=js server saves native Overworld and Nether regions');
  const nbtOw = firstChunkNbt(owSaved.regions['region/r.0.0.mca']);
  ok(nbtOw.yPos === -4 && nbtOw.Freebuff && nbtOw.Freebuff.minY === -64 &&
     nbtOw.Freebuff.height === 384 &&
     Array.isArray(nbtOw.Freebuff.sections263) && nbtOw.Freebuff.sections263.length === 24,
    'native Overworld NBT uses yPos -4 and minY -64 / height 384');
  const ysOw = sectionYs(nbtOw);
  ok(ysOw.length === 24 && ysOw[0] === -4 && ysOw[ysOw.length - 1] === 19,
    'native Overworld NBT section Y values cover -4..19');
  ok(paletteNames(nbtOw).has('minecraft:stone'),
    'native Overworld vanilla palette holds native block names');
  ok(sameNativeSections(nativeSectionsFromNbt(nbtOw), ow.sections263),
    'native Overworld Freebuff.sections263 matches the source chunk');
  const owDec = readRegion(decodeBase64(owSaved.regions['region/r.0.0.mca']), 0);
  ok(owDec.length === 1 && owDec[0].minY === -64 && owDec[0].height === 384 &&
     owDec[0].stateFormat === 'mc263' && sameNativeSections(owDec[0].sections263, ow.sections263),
    'Overworld native region chunk decodes with sections263 and dimension height');

  const freshOw = serverHarness('42', 'http://localhost/');
  const owRestored = freshOw.restoreNbtChunks(owSaved);
  ok(owRestored === 2,
    'fresh server restores native Overworld and Nether chunks from the ?convert=js save (' + owRestored + ')');
  const backOw = freshOw.chunks.get('0:0,0');
  const backOwNether = freshOw.dimChunks.get(-1) && freshOw.dimChunks.get(-1).get('-1:0,0');
  ok(!!backOw && backOw.minY === -64 && backOw.height === 384 &&
     sameNativeSections(backOw.sections263, ow.sections263) &&
     backOw.secs === undefined && !!backOw.biomes263,
    'restored native Overworld chunk keeps sections263 and height only');
  ok(!!backOwNether && backOwNether.minY === 0 && backOwNether.height === 256 &&
     sameNativeSections(backOwNether.sections263, nc.sections263),
    'restored ?convert=js Nether chunk keeps native sections263 and height');
  const gotOw = freshOw.getChunk(0, 0);
  ok(gotOw === backOw && sameNativeSections(gotOw.sections263, ow.sections263),
    'restored native Overworld chunk loads in place without regeneration');
}

if (fails) {
  console.error(fails + ' failure(s) out of ' + checks + ' checks');
  process.exit(1);
}
console.log('nether/end 26.3 wiring: all ' + checks + ' checks passed');
