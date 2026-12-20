// 26.3 template-pass worker / browser plumbing gate (item 10).
// Run: node tests/test-worker-template263.mjs
//
// Checks that:
//   * the gen263 module worker accepts templatePack + templatePaintPack and
//     produces the same decorated bytes and template side-channel records as
//     the main-thread adapter;
//   * the worker forwards structureBlockEntities, structureChests,
//     structureSpawners, structureEntities and templateInfo on chunk messages
//     and reports the Rust template painter in its ready message;
//   * the server fetches data/structure-templates-paint.bin (and falls back to
//     assets/minecraft/structure-templates-paint.bin) with magic validation;
//   * the Rust template painter actually runs in the worker (paintReady).
import fs from 'node:fs';
import assert from 'node:assert';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const structure2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));
const templatePack = new Uint8Array(fs.readFileSync(root + 'app/assets/minecraft/structure-templates.bin'));
const templatePaintPack = new Uint8Array(fs.readFileSync(root + 'app/assets/minecraft/structure-templates-paint.bin'));
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));

let checks = 0, fails = 0;
function ok(cond, name) {
  checks++;
  if (cond) console.log('PASS ' + name);
  else { console.error('FAIL ' + name); fails++; }
  return !!cond;
}

const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
await loadMcrs();
const { createGenerator263Adapter } = await import('../app/js/local/gen263.js');
const { LocalServer } = await import('../app/js/local/server.js');

function bytes(chunk) {
  const parts = [];
  for (const s of (chunk.sections263 || chunk.sections || [])) parts.push(Buffer.from(s ? s.buffer : new Uint16Array(4096).buffer));
  if (chunk.biomes263) parts.push(Buffer.from(chunk.biomes263.buffer));
  parts.push(Buffer.from(chunk.biomes.buffer));
  return Buffer.concat(parts);
}

// Seed 42, chunk (19,-15) holds the real trial_chambers start (see
// tests/test-jigsaw-live263.mjs): it has 259 pieces, Rust-painted pieces and
// JS-fallback pieces (processors), plus template block entities/spawners.
const SEED = '42', CX = 19, CZ = -15;
const main = createGenerator263Adapter({
  seed: SEED, data, blocks263, biomes263, blocks18, biomes18,
  structure2Tables, templatePack, templatePaintPack,
});
const mainChunk = main.genChunk(CX, CZ);
const mainInfo = mainChunk.templateInfo || {};
ok(mainInfo.rustBlocks > 0, 'main thread: Rust template painter painted blocks (' + mainInfo.rustBlocks + ')');
ok(mainInfo.jsBlocks > 0 && mainInfo.jsFallbacks > 0, 'main thread: JS fallback pieces are counted (' + mainInfo.jsBlocks + ' blocks, ' + mainInfo.jsFallbacks + ' pieces)');
ok(Array.isArray(mainInfo.fallbackTemplates) && mainInfo.fallbackTemplates.length > 0, 'main thread: fallbackTemplates lists JS-painted templates');
ok(Array.isArray(mainChunk.structureBlockEntities) && mainChunk.structureBlockEntities.length > 0, 'main thread: structureBlockEntities populated (' + mainChunk.structureBlockEntities.length + ')');
ok(Array.isArray(mainChunk.structureSpawners) && mainChunk.structureSpawners.length > 0, 'main thread: structureSpawners populated (' + mainChunk.structureSpawners.length + ')');
ok(mainChunk.structureBlockEntities.every((r) => r && r.nbt && typeof r.nbt === 'object'), 'main thread: block entity NBT records are plain objects');
// Shipwreck (seed 42, chunk 1,130) carries a marker chest with a real loot table.
const SHIP = { cx: 1, cz: 130 };
const mainShip = main.genChunk(SHIP.cx, SHIP.cz);
ok(Array.isArray(mainShip.structureChests) && mainShip.structureChests.length > 0, 'main thread: structureChests populated on shipwreck chunk (' + (mainShip.structureChests || []).length + ')');
ok((mainShip.structureChests || []).some((r) => r.lootTable === 'chests/shipwreck_supply'), 'main thread: shipwreck chest uses the real chests/shipwreck_supply table');
ok((mainShip.structureBlockEntities || []).some((r) => r.block === 'chest' && r.nbt && typeof r.nbt.LootTable === 'string'), 'main thread: shipwreck chest has a block entity record with LootTable NBT');

// ---- gen263 worker --------------------------------------------------------
let ready = null;
const chunks = [];
globalThis.self = {
  postMessage: (m) => {
    if (m.type === 'ready') ready = m;
    else if (m.type === 'chunk') chunks.push(m);
  },
};
await import('../app/js/local/gen263-worker.js');
globalThis.self.onmessage({
  data: {
    type: 'init', seed: SEED, data, blocks263, biomes263, blocks18, biomes18,
    structure2Tables, templatePack, templatePaintPack,
  },
});
{
  const t0 = Date.now();
  while (!ready && Date.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 20));
}
ok(!!ready && !ready.error, 'worker init answered' + (ready && ready.error ? ': ' + ready.error : ''));
ok(!!ready && ready.wasm && ready.wasm.templates === true, 'worker ready: 26.3 template pack loaded (templates=true)');
ok(!!ready && ready.wasm && ready.wasm.templatePackReceived === true, 'worker ready: templatePack was received');
ok(!!ready && ready.wasm && ready.wasm.templatesPaint === true, 'worker ready: Rust template painter ready (templatesPaint=true)');
ok(!!ready && ready.wasm && ready.wasm.templatePaintPackReceived === true, 'worker ready: templatePaintPack was received');

globalThis.self.onmessage({ data: { type: 'gen', cx: CX, cz: CZ, dim: 0, token: 77, fast: false } });
{
  const t0 = Date.now();
  while (!chunks.length && Date.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 20));
}
const wm = chunks[0];
ok(!!wm && !wm.error, 'worker produced the decorated chunk' + (wm && wm.error ? ': ' + wm.error : ''));
if (wm) {
  ok(Array.isArray(wm.sections263) && wm.sections263.length === 24, 'worker posts 24 native sections');
  assert.deepStrictEqual(bytes(wm), bytes(mainChunk), 'worker chunk bytes differ from main thread');
  ok(true, 'worker decorated bytes identical to the main-thread adapter');
  ok(Array.isArray(wm.structureBlockEntities), 'worker forwards structureBlockEntities');
  ok(Array.isArray(wm.structureChests), 'worker forwards structureChests');
  ok(Array.isArray(wm.structureSpawners), 'worker forwards structureSpawners');
  ok(Array.isArray(wm.structureEntities), 'worker forwards structureEntities');
  ok(!!wm.templateInfo && wm.templateInfo.rustBlocks > 0 && wm.templateInfo.jsFallbacks > 0,
    'worker forwards templateInfo with Rust + fallback counts (rust ' + (wm.templateInfo && wm.templateInfo.rustBlocks) + ', js ' + (wm.templateInfo && wm.templateInfo.jsBlocks) + ')');
  ok(wm.structureBlockEntities.length === mainChunk.structureBlockEntities.length,
    'worker block entity records match the main thread (' + wm.structureBlockEntities.length + ')');
  ok(wm.structureSpawners.length === mainChunk.structureSpawners.length,
    'worker spawner records match the main thread (' + wm.structureSpawners.length + ')');
  ok(wm.structureEntities.length === mainChunk.structureEntities.length,
    'worker entity records match the main thread (' + wm.structureEntities.length + ')');
  ok(JSON.stringify(wm.templateInfo) === JSON.stringify(mainChunk.templateInfo),
    'worker templateInfo equals the main-thread templateInfo');
  ok(JSON.stringify(wm.structureSpawners) === JSON.stringify(mainChunk.structureSpawners),
    'worker spawner records equal the main-thread records');
  // structured-clone safety: no BigInt or functions anywhere in the records
  let cloneOk = true;
  try { structuredClone({ a: wm.structureBlockEntities, b: wm.structureChests, c: wm.structureSpawners, d: wm.structureEntities }); }
  catch { cloneOk = false; }
  ok(cloneOk, 'worker template records are structured-clone safe');
  ok(wm.fast === false && wm.dim === 0 && wm.cx === CX && wm.cz === CZ, 'worker chunk message keeps routing fields');
}
// Ship the chest chunk through the worker too and compare its records.
chunks.length = 0;
globalThis.self.onmessage({ data: { type: 'gen', cx: SHIP.cx, cz: SHIP.cz, dim: 0, token: 78, fast: false } });
{
  const t0 = Date.now();
  while (!chunks.length && Date.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 20));
}
const ws = chunks[0];
ok(!!ws && !ws.error, 'worker produced the shipwreck chunk' + (ws && ws.error ? ': ' + ws.error : ''));
if (ws) {
  ok(bytes(ws).equals(bytes(mainShip)), 'worker shipwreck bytes identical to the main thread');
  ok(Array.isArray(ws.structureChests) && ws.structureChests.length === mainShip.structureChests.length,
    'worker forwards structureChests on the shipwreck chunk (' + (ws.structureChests || []).length + ')');
  ok((ws.structureChests || []).some((r) => typeof r.lootTable === 'string' && /chests\/shipwreck_/.test(r.lootTable)),
    'worker chest records use real 26.3 structure loot tables');
  ok((ws.structureChests || []).every((r) => typeof r.lootTable === 'string' && r.lootTable.length > 0), 'worker chest records carry real loot table names');
  ok(JSON.stringify(ws.structureChests) === JSON.stringify(mainShip.structureChests), 'worker chest records equal the main-thread records');
  ok(JSON.stringify(ws.structureBlockEntities) === JSON.stringify(mainShip.structureBlockEntities), 'worker block entity records equal the main-thread records');
  ok(!!ws.templateInfo && JSON.stringify(ws.templateInfo) === JSON.stringify(mainShip.templateInfo), 'worker templateInfo equals the main-thread templateInfo on the shipwreck chunk');
}

// ---- server paint pack fetch ---------------------------------------------
const magic = 'MCT263R1';
const good = new Uint8Array(templatePaintPack.length);
good.set(templatePaintPack);
const realFetch = globalThis.fetch;
const realLoc = globalThis.location;
let seenUrls = [];
function mockFetch(handler) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    seenUrls.push(u);
    return handler(u);
  };
}
globalThis.location = { href: 'https://example.test/play/' };
mockFetch((u) => {
  if (u.endsWith('data/structure-templates-paint.bin')) {
    return { ok: true, arrayBuffer: async () => good.buffer.slice(good.byteOffset, good.byteOffset + good.byteLength) };
  }
  return { ok: false, arrayBuffer: async () => new ArrayBuffer(0) };
});
{
  const fake = { _templatePaintPackPromise: null };
  const got = await LocalServer.prototype.fetchTemplatePaintPack.call(fake);
  ok(got && got instanceof Uint8Array && got.byteLength === good.byteLength, 'server fetchTemplatePaintPack reads data/structure-templates-paint.bin');
  ok(got && String.fromCharCode(...got.subarray(0, 8)) === magic, 'server paint pack has the MCT263R1 magic');
}
// fallback to the assets path when data/ is missing
seenUrls = [];
globalThis.location = { href: 'https://example.test/play/' };
mockFetch((u) => {
  if (u.endsWith('assets/minecraft/structure-templates-paint.bin')) {
    return { ok: true, arrayBuffer: async () => good.buffer.slice(good.byteOffset, good.byteOffset + good.byteLength) };
  }
  return { ok: false, arrayBuffer: async () => new ArrayBuffer(0) };
});
{
  const fake = { _templatePaintPackPromise: null };
  const got = await LocalServer.prototype.fetchTemplatePaintPack.call(fake);
  ok(got && got.byteLength === good.byteLength, 'server fetchTemplatePaintPack falls back to assets/minecraft/structure-templates-paint.bin');
  ok(seenUrls.some((u) => u.endsWith('data/structure-templates-paint.bin')) && seenUrls.some((u) => u.endsWith('assets/minecraft/structure-templates-paint.bin')),
    'server tries data/ then assets/ for the paint pack');
}
// bad magic is rejected and returns null
globalThis.location = { href: 'https://example.test/play/' };
mockFetch(() => ({ ok: true, arrayBuffer: async () => new Uint8Array(128).buffer }));
{
  const fake = { _templatePaintPackPromise: null };
  const got = await LocalServer.prototype.fetchTemplatePaintPack.call(fake);
  ok(got === null, 'server fetchTemplatePaintPack rejects a bad magic and returns null');
}
// unavailable fetch returns null (JS fallback stays safe)
globalThis.fetch = undefined;
{
  const fake = { _templatePaintPackPromise: null };
  const got = await LocalServer.prototype.fetchTemplatePaintPack.call(fake);
  ok(got === null, 'server fetchTemplatePaintPack returns null without fetch');
}
globalThis.fetch = realFetch;
globalThis.location = realLoc;

// ---- build-share ships the paint pack in dist/data ------------------------
const shareSrc = fs.readFileSync(root + 'tools/build-share.mjs', 'utf8');
ok(shareSrc.includes('structure-templates-paint.bin') && /cp\(join\("app\/assets\/minecraft\/structure-templates-paint\.bin"\), join\(dataOut, "structure-templates-paint\.bin"\)\)/.test(shareSrc),
  'build-share copies the paint pack into dist/data');
ok(/SKIP_ASSET_FILES = new Set\(\[[\s\S]*structure-templates-paint\.bin/.test(shareSrc),
  'build-share skips duplicating the paint pack under dist/assets');
ok(shareSrc.includes('app/data/mc263-structure-loot.json'),
  'build-share allows the bundled structure loot table data');

console.log(`\nworker template plumbing 263: ${checks} checks, ${fails} failed`);
if (fails) process.exit(1);
