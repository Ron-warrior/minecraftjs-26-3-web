// Focused save/reload gate for native 26.3 Nether and End chunks.
//
// Checks:
//   1. Native Nether/End chunks save sections263 + minY/height in Freebuff
//      and decode through the Rust CDEC v2 path (and through ?codec=js).
//   2. Restored region chunks keep sections263 and legacy cells; a second
//      save/reload keeps them too.
//   3. Old legacy Nether/End saves still load through the legacy path.
//   4. ?convert=js keeps native sections263 and native Overworld saves work.
// Run: node tests/test-nether-end-save263.mjs
import fs from 'node:fs';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
let fails = 0, checks = 0;
const ok = (cond, msg) => {
  checks++;
  if (cond) console.log('ok   ' + msg);
  else { console.error('FAIL ' + msg); fails++; }
};

globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();
ok(api && api.impl === 'wasm', 'wasm core loaded');

const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const tables2 = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));

const shared = await import('../app/js/modules/shared.js');
shared.initBlocks263(blocks263);
shared.initBiomes263(biomes263);
const {
  readRegion, readNbt, plain, inflate, decodeBase64, initCodecWasm, codecWasmStats,
} = shared;
const { buildStateTable, createGenerator263Adapter } = await import('../app/js/local/gen263.js');
const { createNether263Generator, createEnd263Generator } = await import('../app/js/local/vanilla26/nether-end-wasm263.js');
const { LocalServer } = await import('../app/js/local/server.js');
const { FakeConn } = await import('../app/js/local/transport.js');
const { createNetherGenerator } = await import('../app/js/local/nethergen.js');
const { createEndGenerator } = await import('../app/js/local/endergen.js');

const stateTable = buildStateTable(blocks263, blocks18).table;

function nonEmptySections(secs) {
  const out = [];
  for (let i = 0; i < (secs || []).length; i++) {
    const s = secs[i];
    if (!s) continue;
    for (let j = 0; j < 4096; j++) if (s[j]) { out.push(i); break; }
  }
  return out;
}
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
  if (bytes[start + 4] !== 2) throw new Error('unexpected chunk compression ' + bytes[start + 4]);
  return plain(readNbt(inflate(bytes.subarray(start + 5, start + 4 + len))).value);
}
function paletteNames(nbt) {
  const out = new Set();
  for (const sec of nbt.sections || []) {
    for (const p of (sec.block_states && sec.block_states.palette) || []) {
      if (p && p.Name) out.add(p.Name);
    }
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

function serverHarness(seed, href) {
  globalThis.location = { href: String(href || 'http://localhost/') };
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

// Generate one native chunk of each dimension.
const ng = createNether263Generator({
  seed: '42', data, stateTable, structures: true,
  structures2: { tables: tables2, stateTable, biomes263 }, biomes263,
});
const eg = createEnd263Generator({
  seed: '42', data, stateTable, structures: true,
  structures2: { tables: tables2, stateTable, biomes263 }, biomes263,
});
ok(ng.ready && !ng.info.error && eg.ready && !eg.info.error, 'native Nether/End bridges are ready');
const nc = ng.genChunk(0, 0);
const ec = eg.genChunk(0, 0);
ok(Array.isArray(nc.sections263) && nc.sections263.length === 24 && nonEmptySections(nc.sections263).length > 0 &&
   Array.isArray(ec.sections263) && ec.sections263.length === 24 && nonEmptySections(ec.sections263).length > 0,
  'native Nether/End chunks carry sections263');

// ---- 1. native Nether/End save + region decode (Rust CDEC v2 and ?codec=js) --
const sav = serverHarness('42', 'http://localhost/');
sav.storeChunk(0, 0, -1, nativeChunkForSave(nc.sections263, nc.sections, nc.biomes, nc.structures));
sav.storeChunk(0, 0, 1, nativeChunkForSave(ec.sections263, ec.sections, ec.biomes, ec.structures));
const saved = sav.writeNbtSave({
  name: 'NativeNetherEndSave', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {}, generator: '263',
});
ok(!!saved.regions && !!saved.regions['DIM-1/region/r.0.0.mca'] &&
   !!saved.regions['DIM1/region/r.0.0.mca'] && saved.savedChunks === 2,
  'native Nether/End chunks save under DIM-1 and DIM1 regions');

const nbtN = firstChunkNbt(saved.regions['DIM-1/region/r.0.0.mca']);
const nbtE = firstChunkNbt(saved.regions['DIM1/region/r.0.0.mca']);
ok(nbtN.yPos === 0 && nbtE.yPos === 0 &&
   nbtN.Freebuff && nbtN.Freebuff.minY === 0 && nbtN.Freebuff.height === 256 &&
   nbtE.Freebuff && nbtE.Freebuff.minY === 0 && nbtE.Freebuff.height === 256,
  'native Nether/End NBT stores yPos 0 and Freebuff minY/height 0/256');
ok(Array.isArray(nbtN.Freebuff.sections263) && nbtN.Freebuff.sections263.length === 24 &&
   nbtN.Freebuff.sections263.every((e) => e instanceof Uint8Array) &&
   nbtN.Freebuff.sections263.some((e) => e.length === 8192) &&
   nbtN.Freebuff.sections263.some((e) => e.length === 0),
  'native Nether NBT stores 24 Freebuff.sections263 byte arrays');
ok(sameNativeSections(nativeSectionsFromNbt(nbtN), nc.sections263) &&
   sameNativeSections(nativeSectionsFromNbt(nbtE), ec.sections263),
  'Freebuff.sections263 bytes match the source chunks');
ok(sectionYs(nbtN).length === 16 && sectionYs(nbtN).every((y) => y >= 0 && y <= 15) &&
   sectionYs(nbtE).length === 16 && sectionYs(nbtE).every((y) => y >= 0 && y <= 15),
  'native Nether/End NBT sections cover only Y 0..15');
const palN = paletteNames(nbtN), palE = paletteNames(nbtE);
ok(palN.has('minecraft:netherrack') && palN.has('minecraft:nether_bricks') &&
   palE.has('minecraft:end_stone') && palE.has('minecraft:end_portal') && palE.has('minecraft:bedrock'),
  'native Nether/End vanilla palettes hold native block names');

const savedLoc = globalThis.location;
const savedCodecFlag = globalThis.__mcCodecPath;
delete globalThis.__mcCodecPath;
globalThis.location = { href: 'http://localhost/' };
const codecWasm = await initCodecWasm(true);
ok(!!codecWasm && codecWasmStats().ready && !codecWasmStats().forced,
  'codec wasm is ready for default decode');
const stats0 = codecWasmStats();
const decN = readRegion(decodeBase64(saved.regions['DIM-1/region/r.0.0.mca']), -1);
const decE = readRegion(decodeBase64(saved.regions['DIM1/region/r.0.0.mca']), 1);
const stats1 = codecWasmStats();
ok(stats1.chunk.rust - stats0.chunk.rust >= 2,
  'native Nether/End reloads decode through Rust CDEC v2 (' + (stats1.chunk.rust - stats0.chunk.rust) + ' calls)');
ok(decN.length === 1 && decN[0].dim === -1 && decN[0].minY === 0 && decN[0].height === 256 &&
   decN[0].stateFormat === 'mc263' && sameNativeSections(decN[0].sections263, nc.sections263) &&
   chunkBytes(decN[0].sections, decN[0].biomes).equals(chunkBytes(nc.sections, nc.biomes)),
  'Rust decode restores exact native Nether sections263, height and legacy cells');
ok(decE.length === 1 && decE[0].dim === 1 && decE[0].minY === 0 && decE[0].height === 256 &&
   decE[0].stateFormat === 'mc263' && sameNativeSections(decE[0].sections263, ec.sections263) &&
   chunkBytes(decE[0].sections, decE[0].biomes).equals(chunkBytes(ec.sections, ec.biomes)),
  'Rust decode restores exact native End sections263, height and legacy cells');

globalThis.location = { href: 'http://localhost/?codec=js', search: '?codec=js' };
delete globalThis.__mcCodecPath;
ok(codecWasmStats().forced === true, '?codec=js marks the codec as forced to JS');
const forcedRust0 = codecWasmStats().chunk.rust;
const jsDecN = readRegion(decodeBase64(saved.regions['DIM-1/region/r.0.0.mca']), -1);
const jsDecE = readRegion(decodeBase64(saved.regions['DIM1/region/r.0.0.mca']), 1);
ok(codecWasmStats().chunk.rust === forcedRust0,
  '?codec=js does not call the Rust chunk decoder');
ok(jsDecN.length === 1 && jsDecN[0].stateFormat === 'mc263' && jsDecN[0].minY === 0 && jsDecN[0].height === 256 &&
   sameNativeSections(jsDecN[0].sections263, nc.sections263) &&
   chunkBytes(jsDecN[0].sections, jsDecN[0].biomes).equals(chunkBytes(nc.sections, nc.biomes)) &&
   jsDecE.length === 1 && jsDecE[0].stateFormat === 'mc263' && jsDecE[0].minY === 0 && jsDecE[0].height === 256 &&
   sameNativeSections(jsDecE[0].sections263, ec.sections263) &&
   chunkBytes(jsDecE[0].sections, jsDecE[0].biomes).equals(chunkBytes(ec.sections, ec.biomes)),
  '?codec=js JS decode restores the same native Nether/End chunks');
globalThis.location = savedLoc;
if (savedCodecFlag !== undefined) globalThis.__mcCodecPath = savedCodecFlag;
else delete globalThis.__mcCodecPath;

// ---- 2. restore and re-save keep sections263 --------------------------------
const fresh = serverHarness('42', 'http://localhost/');
const restored = fresh.restoreNbtChunks(saved);
ok(restored === 2, 'fresh server restores 2 native Nether/End chunks (' + restored + ')');
const backN = fresh.dimChunks.get(-1) && fresh.dimChunks.get(-1).get('-1:0,0');
const backE = fresh.dimChunks.get(1) && fresh.dimChunks.get(1).get('1:0,0');
ok(!!backN && backN.d === -1 && backN.minY === 0 && backN.height === 256 &&
   sameNativeSections(backN.sections263, nc.sections263) &&
   chunkBytes(backN.secs, backN.biomes).equals(chunkBytes(nc.sections, nc.biomes)),
  'restored Nether chunk keeps sections263, height and legacy cells');
ok(!!backE && backE.d === 1 && backE.minY === 0 && backE.height === 256 &&
   sameNativeSections(backE.sections263, ec.sections263) &&
   chunkBytes(backE.secs, backE.biomes).equals(chunkBytes(ec.sections, ec.biomes)),
  'restored End chunk keeps sections263, height and legacy cells');

const saved2 = fresh.writeNbtSave({
  name: 'NativeNetherEndSave2', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {}, generator: '263',
});
const nbtN2 = firstChunkNbt(saved2.regions['DIM-1/region/r.0.0.mca']);
const nbtE2 = firstChunkNbt(saved2.regions['DIM1/region/r.0.0.mca']);
ok(sameNativeSections(nativeSectionsFromNbt(nbtN2), nc.sections263) &&
   sameNativeSections(nativeSectionsFromNbt(nbtE2), ec.sections263),
  'native sections263 survive a second save');
const fresh2 = serverHarness('42', 'http://localhost/');
ok(fresh2.restoreNbtChunks(saved2) === 2, 'second fresh server restores the re-saved chunks');
const backN2 = fresh2.dimChunks.get(-1) && fresh2.dimChunks.get(-1).get('-1:0,0');
const backE2 = fresh2.dimChunks.get(1) && fresh2.dimChunks.get(1).get('1:0,0');
ok(!!backN2 && sameNativeSections(backN2.sections263, nc.sections263) &&
   !!backE2 && sameNativeSections(backE2.sections263, ec.sections263),
  'native sections263 survive a second reload');

// Restored chunk loads in place without regeneration.
fresh2.dimChunks.set(0, fresh2.chunks);
fresh2.chunks = fresh2.dimChunks.get(-1);
fresh2._dimSwitch = true; fresh2.dim = -1; fresh2._dimSwitch = false;
const gotN = fresh2.getChunk(0, 0);
ok(gotN === backN2 && sameNativeSections(gotN.sections263, nc.sections263) &&
   fresh2.genStats().nether.chunks === 0,
  'restored native Nether chunk loads in place without regeneration');

// ---- 3. legacy Nether/End save still loads through the legacy path ----------
const oldN = createNetherGenerator('42', { structures: false }).genChunk(0, 0);
const oldE = createEndGenerator('42', { structures: false }).genChunk(0, 0);
ok(!oldN.sections263 && !oldE.sections263, 'legacy generators make legacy-only chunks');
const old = serverHarness('42', 'http://localhost/');
old.storeChunk(0, 0, -1, { sections: oldN.sections, biomes: oldN.biomes, structures: oldN.structures || { starts: {}, References: {} }, fast: false });
old.storeChunk(0, 0, 1, { sections: oldE.sections, biomes: oldE.biomes, structures: oldE.structures || { starts: {}, References: {} }, fast: false });
const legacySaved = old.writeNbtSave({
  name: 'LegacyNetherEndSave', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {}, generator: '263',
});
const legacyNbtN = firstChunkNbt(legacySaved.regions['DIM-1/region/r.0.0.mca']);
const legacyNbtE = firstChunkNbt(legacySaved.regions['DIM1/region/r.0.0.mca']);
ok(legacyNbtN.yPos === 0 && legacyNbtE.yPos === 0 &&
   !('sections263' in (legacyNbtN.Freebuff || {})) && !('minY' in (legacyNbtN.Freebuff || {})) &&
   !('height' in (legacyNbtN.Freebuff || {})) &&
   !('sections263' in (legacyNbtE.Freebuff || {})) && !('minY' in (legacyNbtE.Freebuff || {})),
  'legacy Nether/End NBT keeps the old shape without native fields');
const legacyDecN = readRegion(decodeBase64(legacySaved.regions['DIM-1/region/r.0.0.mca']), -1);
const legacyDecE = readRegion(decodeBase64(legacySaved.regions['DIM1/region/r.0.0.mca']), 1);
ok(legacyDecN.length === 1 && !legacyDecN[0].sections263 &&
   legacyDecE.length === 1 && !legacyDecE[0].sections263,
  'legacy Nether/End region chunks decode without sections263');
const legacyFresh = serverHarness('42', 'http://localhost/');
ok(legacyFresh.restoreNbtChunks(legacySaved) === 2, 'legacy Nether/End save restores 2 chunks');
const legacyBackN = legacyFresh.dimChunks.get(-1) && legacyFresh.dimChunks.get(-1).get('-1:0,0');
const legacyBackE = legacyFresh.dimChunks.get(1) && legacyFresh.dimChunks.get(1).get('1:0,0');
ok(!!legacyBackN && !legacyBackN.sections263 &&
   chunkBytes(legacyBackN.secs, legacyBackN.biomes).equals(chunkBytes(oldN.sections, oldN.biomes)) &&
   !!legacyBackE && !legacyBackE.sections263 &&
   chunkBytes(legacyBackE.secs, legacyBackE.biomes).equals(chunkBytes(oldE.sections, oldE.biomes)),
  'restored legacy Nether/End chunks keep legacy cells only');

// ---- 4. ?convert=js and Overworld native save no-regression -----------------
const convAdapter = createGenerator263Adapter({
  seed: '42', data, blocks263, biomes263, blocks18, biomes18, convertPath: 'js',
});
ok(convAdapter.convertInfo && convAdapter.convertInfo.used === false &&
   convAdapter.convertInfo.error === 'js path selected',
  '?convert=js adapter selects the JS conversion path');
const ow = convAdapter.genChunk(0, 0);
ok(Array.isArray(ow.sections263) && ow.sections263.length === 24 && nonEmptySections(ow.sections263).length > 0 &&
   Array.isArray(ow.sections) && nonEmptySections(ow.sections).length > 0,
  '?convert=js Overworld chunk still has native sections263 and legacy cells');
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
const ysOw = sectionYs(nbtOw);
ok(nbtOw.yPos === -4 && nbtOw.Freebuff && nbtOw.Freebuff.minY === -64 && nbtOw.Freebuff.height === 384 &&
   Array.isArray(nbtOw.Freebuff.sections263) && nbtOw.Freebuff.sections263.length === 24 &&
   sameNativeSections(nativeSectionsFromNbt(nbtOw), ow.sections263),
  'native Overworld NBT stores yPos -4, minY -64, height 384 and exact sections263');
ok(ysOw.length === 24 && ysOw[0] === -4 && ysOw[ysOw.length - 1] === 19 &&
   paletteNames(nbtOw).has('minecraft:stone'),
  'native Overworld sections cover Y -4..19 with native palette names');
const owDec = readRegion(decodeBase64(owSaved.regions['region/r.0.0.mca']), 0);
ok(owDec.length === 1 && owDec[0].minY === -64 && owDec[0].height === 384 &&
   owDec[0].stateFormat === 'mc263' && sameNativeSections(owDec[0].sections263, ow.sections263) &&
   chunkBytes(owDec[0].sections, owDec[0].biomes).equals(chunkBytes(ow.sections, ow.biomes)),
  'Overworld native region decodes with sections263, height and legacy cells');
const freshOw = serverHarness('42', 'http://localhost/');
ok(freshOw.restoreNbtChunks(owSaved) === 2, 'fresh server restores native Overworld and Nether chunks');
const backOw = freshOw.chunks.get('0:0,0');
const backOwN = freshOw.dimChunks.get(-1) && freshOw.dimChunks.get(-1).get('-1:0,0');
ok(!!backOw && backOw.minY === -64 && backOw.height === 384 &&
   sameNativeSections(backOw.sections263, ow.sections263) &&
   chunkBytes(backOw.secs, backOw.biomes).equals(chunkBytes(ow.sections, ow.biomes)) &&
   !!backOwN && backOwN.minY === 0 && backOwN.height === 256 &&
   sameNativeSections(backOwN.sections263, nc.sections263),
  'restored native Overworld/Nether chunks keep sections263, height and legacy cells');
const gotOw = freshOw.getChunk(0, 0);
ok(gotOw === backOw && sameNativeSections(gotOw.sections263, ow.sections263),
  'restored native Overworld chunk loads in place');

if (fails) {
  console.error(fails + ' failure(s) out of ' + checks + ' checks');
  process.exit(1);
}
console.log('nether/end 26.3 save/reload: all ' + checks + ' checks passed');
