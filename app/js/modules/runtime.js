// Module runtime: loads optional parts of the game (singleplayer, multiplayer,
// sound files, third-party modules) on first use, from the network or from a
// file the user picked. Loaded module code is cached in IndexedDB so it runs
// offline after the first download. Hosted builds load modules from files
// next to the page; the single-file build loads them from moduleBase (a
// GitHub Pages / CDN URL the build embeds).
//
// Module packs come in four shapes (see module-types.js):
//   .js    one ES module; first line //mcjs-module {json}
//   .py    one Python file; first line # mcjs-module {json} (Pyodide host)
//   .wasm  only inside a zip pack, with JS glue (wasm-host.js)
//   .zip   manifest.json + entry file + optional assets (js, py or wasm glue)
// Third-party modules get the api v2 object (game-api.js): world/player
// helpers, hooks, chat, sound, storage, and a real renderer swap
// (render-host.js) that can replace the whole renderer.
import { platform } from '../platform/platform.js';
import { detectPack, parseManifestFromBytes, validateManifest } from './module-types.js';
import { unzip } from './zip.js';
import { createBridge } from './bridge.js';
import { loadWasmPack } from './wasm-host.js';
import { loadPythonModule } from './python-host.js';
import { augmentApi } from './game-api.js';
import { renderHost } from './render-host.js';
// Mod API v1 (mod-api.js): manifest checks (apiVersion, dependencies), the
// content registry hookup (blocks/items/recipes/block entities/loot), the mod
// event bus (world:load, world:save) and the per-mod save-data host.
import { MOD_API_VERSION, attachContentApi, emitModEvent, setDataHost, validateApiManifest } from './mod-api.js';

export const MODULE_PREFIX = 'mods/';
export const BUILTIN_IDS = new Set(['singleplayer', 'multiplayer']);
const EXT_BY_KIND = { js: 'js', py: 'py', wasm: 'wasm', zip: 'zip' };

const cache = new Map(); // id -> Promise<{ mod, bytes, manifest, api }>

function store() {
  try { return platform().files; } catch { return null; }
}

// Per-mod save data host (mod-api.js). One key per mod under mod-data/, JSON
// text, in the same browser file store that holds installed modules and
// worlds. Installed once; every failure is silent (a mod without storage
// keeps working, it just cannot save).
// The v1 data API is synchronous (api.data.get), so the files are read into
// memory once at boot, before any mod activates (preloadModData). An async
// load() here handed mod-api a Promise, which made every get() miss and every
// flush() overwrite the saved file with {} — the mod counter restarted and a
// stored probe value was lost on reload.
const modDataCache = new Map(); // modId -> plain object

// A tiny mirror in localStorage. The file store is the main home, but a browser
// whose IndexedDB connection stalls (open() resolves, transactions never finish)
// would otherwise lose the data silently. Mod data is a small JSON object, so a
// synchronous mirror costs nothing and always answers.
const LS_PREFIX = 'mcjs-mod-data:';
function lsRead(id) {
  try {
    const t = localStorage.getItem(LS_PREFIX + id);
    if (!t) return null;
    const obj = JSON.parse(t);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch { return null; }
}
function lsWrite(id, obj) {
  try { localStorage.setItem(LS_PREFIX + id, JSON.stringify(obj)); return true; } catch { return false; }
}
function lsIds() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LS_PREFIX)) out.push(k.slice(LS_PREFIX.length));
    }
  } catch {}
  return out;
}
const timed = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);

export async function preloadModData() {
  const f = store();
  let n = 0;
  // localStorage first: it is the freshest copy when both exist, and the only
  // copy when the file store does not answer.
  for (const id of lsIds()) {
    const obj = lsRead(id);
    if (obj) { modDataCache.set(id, obj); n++; }
  }
  if (!f) return n;
  let names = [];
  try { names = await timed(f.list('mod-data/'), 2500, []); } catch { names = []; }
  for (const name of names || []) {
    const m = /^mod-data\/([^/]+)\.json$/.exec(String(name));
    if (!m) continue;
    if (modDataCache.has(m[1])) continue; // the mirror is newer
    try {
      const bytes = await timed(f.get(name), 2500, null);
      if (!bytes || !bytes.length) continue;
      const obj = JSON.parse(new TextDecoder().decode(bytes));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) { modDataCache.set(m[1], obj); n++; }
    } catch {}
  }
  return n;
}

let dataHostInstalled = false;
export function installModDataHost() {
  if (dataHostInstalled) return;
  dataHostInstalled = true;
  try {
    setDataHost({
      load(modId) {
        if (!modId) return null;
        const hit = modDataCache.get(String(modId));
        return hit && typeof hit === 'object' ? hit : null;
      },
      save(modId, obj) {
        const f = store();
        if (!f || !modId) return false;
        const id = String(modId);
        let copy = {};
        try { copy = JSON.parse(JSON.stringify(obj == null ? {} : obj)); } catch { copy = {}; }
        modDataCache.set(id, copy);
        const mirrored = lsWrite(id, copy);
        try {
          const text = JSON.stringify(copy);
          f.put('mod-data/' + id + '.json', new TextEncoder().encode(text)).catch(() => {});
          return true;
        } catch { return mirrored; }
      },
    });
  } catch (e) {
    console.warn('[mcjs-mod] save-data host unavailable:', e && e.message ? e.message : e);
  }
}
try { installModDataHost(); } catch {}

function kvKeys() {
  try {
    const kv = window.MCRoot && window.MCRoot.kv;
    return kv && kv.mcAssets ? kv.mcAssets.keys() : null;
  } catch { return null; }
}

// Installed module file names from the files store (names under mods/).
export async function listInstalled() {
  const f = store();
  if (!f) return [];
  const names = await f.list(MODULE_PREFIX).catch(() => []);
  return names.map((n) => n.slice(MODULE_PREFIX.length))
    .filter((n) => /\.(js|py|wasm|zip)$/.test(n) && !n.includes('/'));
}

function extOfFile(file) {
  const m = /\.([a-z0-9]+)$/.exec(file || '');
  return m ? m[1] : 'js';
}

function idOfFile(file) {
  return String(file).replace(/\.(js|py|wasm|zip)$/, '');
}

// The stored file for an id (any pack extension), or null.
async function storedModuleFile(id) {
  const f = store();
  if (!f) return null;
  const names = await listInstalled().catch(() => []);
  const hit = names.find((n) => idOfFile(n) === id) || null;
  if (!hit) return null;
  const bytes = await f.get(MODULE_PREFIX + hit).catch(() => null);
  return bytes ? { file: hit, id, ext: extOfFile(hit), bytes, size: bytes.length } : null;
}

export async function isInstalled(id) {
  return !!(await storedModuleFile(id).catch(() => null));
}

// Size in bytes of a stored module, or 0 when absent.
export async function installedBytes(id) {
  const hit = await storedModuleFile(id).catch(() => null);
  return hit ? hit.size : 0;
}

// Read the manifest of a stored module without running its code.
// Returns null when absent or unreadable (the Modules screen lists the rest).
export async function installedManifest(id) {
  const hit = await storedModuleFile(id).catch(() => null);
  if (!hit) return null;
  try { return await parseManifestAsync(hit.bytes, hit.file); } catch { return null; }
}

// Every stored module with its manifest (for the Modules screen).
export async function listModules() {
  const files = await listInstalled();
  const out = [];
  for (const file of files) {
    const id = idOfFile(file);
    const [manifest, size] = await Promise.all([installedManifest(id), installedBytes(id)]);
    out.push({ id, manifest, size, file, ext: extOfFile(file), type: manifest ? (manifest.type || extOfFile(file)) : extOfFile(file) });
  }
  return out;
}

// Module file bytes: stored copy first, then the network (same folder in the
// hosted build, moduleBase + id + '.js' in the single-file build), then the
// in-file inline registry (embedded modules in one html file).
async function fetchModuleBytes(id, onProgress) {
  const hit = await storedModuleFile(id).catch(() => null);
  // Third-party modules load from their stored copy. Built-in modules ship
  // with the page, so take the current network copy when there is one and keep
  // the stored copy as the offline fallback: a new deploy then reaches a
  // returning player without clearing browser storage.
  const builtin = BUILTIN_IDS.has(id);
  if (hit && !builtin) return hit.bytes;
  const inline = window.__mcInlineModules && window.__mcInlineModules[id];
  if (inline) {
    const bin = atob(String(inline));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  let url = moduleUrl(id);
  if (!window.__mcModuleBase && !window.__mcInlineModules && location.protocol.startsWith('http')) {
    // dist/ keeps modules under modules/ next to play.html; the hosted dev
    // tree keeps them next to the page. Try modules/ first.
    try {
      const probe = await fetch(new URL('modules/' + id + '.js', location.href).href, { method: 'HEAD' }).catch(() => null);
      if (probe && probe.ok) url = new URL('modules/' + id + '.js', location.href).href;
    } catch {}
  }
  let res;
  try { res = await fetch(url); } catch (e) { if (hit) return hit.bytes; throw e; }
  if (!res.ok) {
    if (hit) return hit.bytes;
    throw new Error('Module file not found (' + res.status + '): ' + url);
  }
  const total = Number(res.headers.get('content-length') || 0);
  const f = store();
  if (res.body && res.body.getReader) {
    const reader = res.body.getReader();
    const chunks = [];
    let done = 0;
    for (;;) {
      const { done: fin, value } = await reader.read();
      if (fin) break;
      chunks.push(value);
      done += value.byteLength;
      if (onProgress) onProgress(done, total);
    }
    const out = new Uint8Array(done);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.byteLength; }
    if (f) { try { await f.put(MODULE_PREFIX + id + '.js', out); } catch {} }
    return out;
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  if (f) { try { await f.put(MODULE_PREFIX + id + '.js', buf); } catch {} }
  return buf;
}

export function moduleUrl(id) {
  const inlineBase = window.__mcModuleBase || '';
  if (inlineBase) return inlineBase.replace(/\/?$/, '/') + id + '.js';
  return new URL(id + '.js', location.href).href;
}

// Manifest: a JSON comment on the first line of the module file.
//   //mcjs-module {"id":"singleplayer","name":"Singleplayer","version":"1","core":"core@1","entry":"singleplayer"}
// Python files use "# mcjs-module {...}". The runtime never runs code before
// this parses. Throws on a bad file. Zip packs need the async form below
// (manifest.json inside the zip cannot be read synchronously here).
export function parseManifest(bytes) {
  return parseManifestFromBytes(bytes);
}

async function manifestFromZip(bytes) {
  const files = await unzip(bytes);
  const raw = files.get('manifest.json');
  if (!raw) throw new Error('Zip module pack needs manifest.json at the zip root');
  let j;
  try { j = JSON.parse(new TextDecoder().decode(raw)); }
  catch { throw new Error('Bad module manifest (invalid JSON in manifest.json)'); }
  return { manifest: validateManifest(j), files };
}

// Full manifest read for any pack kind, including zip packs. `name` is the
// picked file name when known (extension fallback only; magic bytes and the
// manifest itself win).
export async function parseManifestAsync(bytes, name = '') {
  const kind = detectPack(bytes, name);
  if (kind === 'zip') {
    const { manifest } = await manifestFromZip(bytes);
    if (!manifest.type || manifest.type === 'zip') {
      const ext = String(manifest.entry || '').split('.').pop().toLowerCase();
      manifest.type = ext === 'wasm' ? 'wasm' : ext === 'py' ? 'py' : 'js';
    }
    return manifest;
  }
  if (kind === 'wasm') {
    throw new Error('Wasm modules must ship as a zip pack with manifest.json, a .wasm file and JS glue');
  }
  return parseManifestFromBytes(bytes);
}

export async function coreVersion() {
  try {
    const f = store();
    if (f) {
      const b = await f.get('core-version.txt').catch(() => null);
      if (b) return new TextDecoder().decode(b).trim();
    }
  } catch {}
  return 'core@1';
}

function checkCore(manifest) {
  return coreVersion().then((core) => {
    if (manifest.core && manifest.core !== core) {
      throw new Error('Module ' + manifest.id + ' needs ' + manifest.core + ', this build is ' + core);
    }
  });
}

// Save raw module bytes under an id. Returns the manifest. Does not run code.
export async function installBytes(id, bytes, name = '') {
  const manifest = await parseManifestAsync(bytes, name);
  if (id && manifest.id !== id) throw new Error('Module id mismatch: file says ' + manifest.id + ', expected ' + id);
  await checkCore(manifest);
  const f = store();
  if (!f) throw new Error('Module storage unavailable');
  const kind = detectPack(bytes, name);
  const ext = EXT_BY_KIND[kind] || 'js';
  // Remove older copies of this id in other pack shapes first.
  for (const old of await listInstalled().catch(() => [])) {
    if (idOfFile(old) === manifest.id && old !== manifest.id + '.' + ext) {
      await f.delete(MODULE_PREFIX + old).catch(() => {});
    }
  }
  await f.put(MODULE_PREFIX + manifest.id + '.' + ext, bytes);
  cache.delete(manifest.id);
  return manifest;
}

// Remove a stored module in every pack shape. Returns true when one existed.
export async function uninstall(id) {
  const f = store();
  if (!f) return false;
  const had = await isInstalled(id);
  for (const old of await listInstalled().catch(() => [])) {
    if (idOfFile(old) === id) await f.delete(MODULE_PREFIX + old).catch(() => {});
  }
  cache.delete(id);
  return had;
}

// Delete the downloaded sound cache (the "sounds" module).
export async function clearSoundCache() {
  let n = 0;
  try {
    const keysFn = kvKeys();
    if (keysFn) {
      const keys = (await keysFn) || [];
      const snd = keys.filter((k) => typeof k === 'string' && k.startsWith('snd:'));
      const kv = window.MCRoot.kv.mcSounds;
      for (const k of snd) { await kv.delete(k).catch(() => {}); n++; }
    }
  } catch {}
  try { if (typeof caches !== 'undefined') await caches.delete('mcjs-sounds'); } catch {}
  return n;
}

// Sound files present in the cache (the "sounds" module size).
export async function soundCacheStats() {
  let count = 0, bytes = 0;
  try {
    const keysFn = kvKeys();
    if (keysFn) {
      const keys = (await keysFn) || [];
      const kv = window.MCRoot.kv.mcSounds;
      for (const k of keys) {
        if (typeof k !== 'string' || !k.startsWith('snd:')) continue;
        count++;
        const v = await kv.get(k).catch(() => null);
        if (v) bytes += v.length || v.byteLength || 0;
      }
    }
  } catch {}
  return { count, bytes };
}


// Module bundles import the core through one specifier each (see shared.js).
// In a bundle that specifier is the bare name "__mc_shared__". Point it at a
// blob module that re-exports window.__mcShared so module code uses the
// exact core objects. Hosted/dev bundles keep relative specifiers; the
// hosted tree resolves them directly and this rewrite is a no-op there
// (the specifier only appears in built bundles).
let _sharedBlobUrl = null;
function sharedBlobUrl() {
  if (_sharedBlobUrl) return _sharedBlobUrl;
  const src = 'const S = window.__mcShared || {};\n' +
    'export const platform=S.platform,tr=S.tr,Screen=S.Screen,TitleScreen=S.TitleScreen,ConfirmScreen=S.ConfirmScreen,DownloadingTerrainScreen=S.DownloadingTerrainScreen,Button=S.Button,TextField=S.TextField,Slider=S.Slider,SlotList=S.SlotList,ListOf=S.ListOf,Reader=S.Reader,Writer=S.Writer,TAG=S.TAG,nbt=S.nbt,writeNbt=S.writeNbt,readNbt=S.readNbt,simplify=S.simplify,C=S.C,decodePacket=S.decodePacket,MODERN_PROTOCOL=S.MODERN_PROTOCOL,createModernSession=S.createModernSession,handleModernLoginPacket=S.handleModernLoginPacket,handleModernConfigPacket=S.handleModernConfigPacket,parseAddress=S.parseAddress,isEaglerAddress=S.isEaglerAddress,formatAddress=S.formatAddress,parseProxyUrl=S.parseProxyUrl,proxyHttpBase=S.proxyHttpBase,decodeBase64=S.decodeBase64,JavaRandom=S.JavaRandom,Cfb8=S.Cfb8,serverHash=S.serverHash,rsaEncrypt=S.rsaEncrypt,decodePng=S.decodePng,decodeUtf8=S.decodeUtf8,encodeUtf8=S.encodeUtf8,nameUuid=S.nameUuid,md5Bytes=S.md5Bytes,Inventory=S.Inventory,ContainerWindow=S.ContainerWindow,copy=S.copy,craftResult=S.craftResult,bannerItem=S.bannerItem,bannerBaseOf=S.bannerBaseOf,bannerPatternsOf=S.bannerPatternsOf,fwFlightOf=S.fwFlightOf,shulkerItem=S.shulkerItem,shulkerSlotsOf=S.shulkerSlotsOf,getPotionEffects=S.getPotionEffects,pairs=S.pairs,blocks=S.blocks,initBlocks=S.initBlocks,staticCollisionBoxes=S.staticCollisionBoxes,initBiomes263=S.initBiomes263,getBiome263=S.getBiome263,getBiome263ByName=S.getBiome263ByName,biomeCount263=S.biomeCount263,mapPixelRgb263=S.mapPixelRgb263,MAP_BASE_COLORS=S.MAP_BASE_COLORS,LEGACY_WATER_MAP=S.LEGACY_WATER_MAP,blockForState=S.blockForState,defaultState263=S.defaultState263,initBlocks263=S.initBlocks263,isAir263=S.isAir263,isSolidRender263=S.isSolidRender263,properties263=S.properties263,stateWith263=S.stateWith263,valueOfState263=S.valueOfState263,describeState263=S.describeState263,stateCount263=S.stateCount263,stateRange263=S.stateRange263,resolveState263=S.resolveState263,renderStateCount263=S.renderStateCount263,faceMask263=S.faceMask263,shade263=S.shade263,renderShape263=S.renderShape263,solidRender263=S.solidRender263,emission263=S.emission263,lightOpacity263=S.lightOpacity263,grassColor263=S.grassColor263,foliageColor263=S.foliageColor263,dryFoliageColor263=S.dryFoliageColor263,waterColor263=S.waterColor263,initTint263=S.initTint263,inflate=S.inflate,deflate=S.deflate,mcrsSync=S.mcrsSync,initCodecWasm=S.initCodecWasm,codecWasmStats=S.codecWasmStats,blockDefs=S.blocks,regBlocks=S.blocks,SLAB_PAIRS=S.pairs,writeLevelDat=S.writeLevelDat,writeRegions=S.writeRegions,readRegion=S.readRegion,buildWorldArchive=S.buildWorldArchive,readWorldArchive=S.readWorldArchive,encodeBase64=S.encodeBase64,generatedTexture=S.generatedTexture,NbtByte=S.NbtByte,NbtShort=S.NbtShort,NbtInt=S.NbtInt,NbtLong=S.NbtLong,NbtFloat=S.NbtFloat,NbtDouble=S.NbtDouble,NbtList=S.NbtList,NBT_TAG=S.NBT_TAG,plain=S.plain,itemToNbt=S.itemToNbt,itemFromNbt=S.itemFromNbt,canonItemNbt=S.canonItemNbt,scoreboardToNbt=S.scoreboardToNbt,scoreboardFromNbt=S.scoreboardFromNbt,advancementsToJson=S.advancementsToJson,advancementsFromJson=S.advancementsFromJson,offlineUuid=S.offlineUuid,mapToNbt=S.mapToNbt,mapFromNbt=S.mapFromNbt,poiToRegion=S.poiToRegion,poiFromRegion=S.poiFromRegion,shulkerBoxEntity=S.shulkerBoxEntity,shulkerSlotsFromEntity=S.shulkerSlotsFromEntity,emitModEvent=S.emitModEvent,runModCommand=S.runModCommand,tickModBlockEntities=S.tickModBlockEntities,spawnModBlockEntity=S.spawnModBlockEntity,removeModBlockEntity=S.removeModBlockEntity,modBlockEntityFor=S.modBlockEntityFor,modLootDrops=S.modLootDrops,modQualifiedName=S.modQualifiedName,modContent=S.modContent,modSmeltingFor=S.modSmeltingFor,modPlacementOf=S.modPlacementOf,runModDispenser=S.runModDispenser,modBlockEntityData=S.modBlockEntityData,setModBlockEntityData=S.setModBlockEntityData,getBlock263ByName=S.getBlock263ByName,cellFromState263=S.cellFromState263,blockName263=S.blockName263,initIds263=S.initIds263,isIds263Ready=S.isIds263Ready,itemName263=S.itemName263,item263Data=S.item263Data,itemId263=S.itemId263,entityName263=S.entityName263,entityId263=S.entityId263,entityLegacyFrom263=S.entityLegacyFrom263,blockState263FromCell=S.blockState263FromCell,initInventory263=S.initInventory263,normalizeItemStack263=S.normalizeItemStack263,toStack263=S.toStack263,inventoryTo263=S.inventoryTo263;\n';
  _sharedBlobUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  return _sharedBlobUrl;
}

function rewriteSharedImports(text) {
  if (!text.includes('__mc_shared__')) return text;
  return text.split('__mc_shared__').join(sharedBlobUrl());
}

async function importJsText(text) {
  const rewritten = rewriteSharedImports(text);
  const url = URL.createObjectURL(new Blob([rewritten], { type: 'text/javascript' }));
  // Do not revoke on success. Revoking as soon as import() resolves can beat
  // the browser's module-graph fetch of a large bundle, and the failure shows
  // up as "Failed to fetch dynamically imported module: blob:…", i.e. the
  // "Check your connection" screen. A module is imported once per session, so
  // keeping the URL is a small, bounded leak.
  try { return await import(url); }
  catch (e) { try { URL.revokeObjectURL(url); } catch {} throw e; }
}

// Host handlers a wasm core or Python module can call over the bridge
// (JSON in, JSON out; errors come back as {__error}, never thrown across).
// JS glue gets the real api object in activate(api) and needs none of this.
function makeBridge(id, api) {
  const bridge = createBridge({ name: id });
  const on = (name, fn) => bridge.on(name, fn);
  const argText = (a) => (typeof a === 'string' ? a : a && typeof a.text === 'string' ? a.text : a && typeof a.message === 'string' ? a.message : '');
  on('chat', (a) => { api.chat(argText(a)); return true; });
  on('say', (a) => { api.chat(argText(a)); return true; });
  on('actionBar', (a) => { api.actionBar(argText(a)); return true; });
  on('log', (a) => { api.log(Array.isArray(a) ? a.join(' ') : String(a == null ? '' : a)); return true; });
  on('warn', (a) => { api.warn(Array.isArray(a) ? a.join(' ') : String(a == null ? '' : a)); return true; });
  on('error', (a) => { api.error(Array.isArray(a) ? a.join(' ') : String(a == null ? '' : a)); return true; });
  on('sound', (a) => api.sound(typeof a === 'string' ? a : (a && a.name) || '', a && typeof a === 'object' ? a : {}));
  on('soundAt', (a) => Array.isArray(a) ? api.soundAt(a[0], a[1], a[2], a[3], a[4], a[5]) : api.soundAt(a.name, a.x, a.y, a.z, a.volume, a.pitch));
  on('storage.get', (a) => api.storage.get(typeof a === 'string' ? a : a.key, null));
  on('storage.set', (a) => { api.storage.set(a.key, a.value); return true; });
  on('storage.remove', (a) => { api.storage.remove(typeof a === 'string' ? a : a.key); return true; });
  on('world.getBlock', (a) => api.world().getBlock(a.x, a.y, a.z));
  on('world.getBlockId', (a) => api.world().getBlockId(a.x, a.y, a.z));
  on('world.heightAt', (a) => api.world().heightAt(a.x, a.z));
  on('world.biomeAt', (a) => api.world().biomeAt(a.x, a.z));
  on('player.pos', () => api.player().pos);
  on('player.teleport', (a) => { api.player().teleport(a.x, a.y, a.z, a.yaw, a.pitch); return true; });
  on('now', () => api.now());
  on('game', () => {
    const g = api.game();
    if (!g) return null;
    return {
      inWorld: !!g.inWorld,
      ticks: g.ticks || 0,
      player: g.player ? { x: g.player.x, y: g.player.y, z: g.player.z, yaw: g.player.yaw, pitch: g.player.pitch } : null,
    };
  });
  return bridge;
}

function setRendererForApi(custom) {
  if (custom === null || custom === undefined) { renderHost.clearRenderer(); return null; }
  return renderHost.setRenderer(custom);
}

// Load a module: fetch (or read the stored copy), parse and check the
// manifest, run the code once, return its exports. Concurrent calls share
// one load. Third-party modules get a per-module api v2 object (their own
// storage namespace, shared screen/world registries); built-in modules keep
// the singleton api the menus open screens through.
export async function loadModule(id, onProgress) {
  if (cache.has(id)) return cache.get(id);
  const task = (async () => {
    const bytes = await fetchModuleBytes(id, onProgress);
    const kind = detectPack(bytes, id + '.js');
    let manifest;
    let files = null;
    if (kind === 'zip') {
      const got = await manifestFromZip(bytes);
      manifest = got.manifest;
      files = got.files;
      if (!manifest.type || manifest.type === 'zip') {
        const ext = String(manifest.entry || '').split('.').pop().toLowerCase();
        manifest.type = ext === 'wasm' ? 'wasm' : ext === 'py' ? 'py' : 'js';
      }
    } else if (kind === 'wasm') {
      throw new Error('Wasm modules must ship as a zip pack with manifest.json, a .wasm file and JS glue');
    } else {
      manifest = parseManifestFromBytes(bytes);
    }
    await checkCore(manifest);
    const builtin = BUILTIN_IDS.has(manifest.id);
    // Mod API v1 checks run before any pack code: apiVersion must be known to
    // this build and every dependency must be installed. A bad manifest throws
    // here, so the Modules screen shows the message and the pack never runs.
    // Packs without apiVersion (every pack that ships today) get 1. The
    // shipped singleplayer/multiplayer parts keep the exact path they had: the
    // v1 checks reserve their ids, so they are not mods and skip both steps.
    if (!builtin) {
      await validateApiManifest(manifest, {
        installed: await listInstalled().catch(() => []).then((names) => names.map(idOfFile)),
      });
    }
    const api = builtin ? moduleApi() : perModuleApi(manifest.id);
    // Read-only view of this module's own manifest and the API level, before
    // activate() runs. The content API adds registerBlock/registerItem/... .
    api.apiVersion = MOD_API_VERSION;
    try { api.manifest = Object.freeze({ ...manifest }); } catch { api.manifest = manifest; }
    if (!builtin) {
      try { attachContentApi(api, manifest); } catch (e) { console.warn('[mcjs-mod] content api:', e && e.message ? e.message : e); }
      // attachContentApi exposes the manifest object; make it read-only so a
      // pack cannot rewrite its own id/version/permissions at run time.
      try { if (api.manifest && !Object.isFrozen(api.manifest)) Object.freeze(api.manifest); } catch {}
    }

    if (kind === 'zip') {
      const type = manifest.type;
      if (type === 'wasm') {
        const bridge = makeBridge(manifest.id, api);
        const pack = await loadWasmPack(files, manifest, bridge);
        await pack.activate(api);
        return { mod: { activate: pack.activate, call: pack.call, dispose: pack.dispose, bridge: pack.bridge, instance: pack.instance }, manifest, bytes, api, bridge: pack.bridge };
      }
      // JavaScript zip packs may bundle helper files the glue needs at
      // runtime (a Python planner, assets). Expose the whole pack map
      // to the glue for this load and hand it a loader for Python
      // helpers, so one pack can mix JS + Python (+ Rust/WASM inside
      // the glue) without a second import. Restores afterwards, so a
      // later module never sees another pack's files.
      const prevPackFiles = globalThis.__mcPackFiles;
      const prevLoadPy = api.loadPythonModule || globalThis.__mcLoadPythonModule || null;
      globalThis.__mcPackFiles = files;
            api.loadPythonModule = async (entrySource, packFiles, bridge) => loadPythonModule(entrySource, packFiles || files, bridge || makeBridge(manifest.id, api));
      api.packFiles = () => files;
      let prevWasmBytes;
      let prevWasmImports;
      try {
      const entryName = files.has(manifest.entry) ? manifest.entry
        : files.has(manifest.id + '.js') ? manifest.id + '.js'
        : files.has(manifest.id + '.py') ? manifest.id + '.py'
        : files.has('main.js') ? 'main.js' : manifest.entry;
      const entryBytes = files.get(entryName);
      if (!entryBytes) throw new Error('Module pack ' + manifest.id + ': missing entry file ' + entryName);
      if (type === 'py' || /\.py$/i.test(entryName)) {
        const bridge = makeBridge(manifest.id, api);
        const pack = await loadPythonModule(new TextDecoder().decode(entryBytes), files, bridge);
        await pack.activate(api);
        return { mod: { activate: pack.activate, call: pack.call, dispose: pack.dispose, bridge: pack.bridge }, manifest, bytes, api, bridge: pack.bridge };
      }
      const wasmName = [...files.keys()].find((k) => /\.wasm$/i.test(k));
      prevWasmBytes = globalThis.__mcWasmBytes;
      prevWasmImports = globalThis.__mcWasmImports;
      if (wasmName && !prevWasmBytes) globalThis.__mcWasmBytes = files.get(wasmName);
      const mod = await importJsText(new TextDecoder().decode(entryBytes));
      if (mod && typeof mod.activate === 'function') await mod.activate(api);
      return { mod, manifest, bytes, api };
      } finally {
        globalThis.__mcPackFiles = prevPackFiles;
        if (!prevWasmBytes) delete globalThis.__mcWasmBytes;
        if (prevWasmBytes) globalThis.__mcWasmBytes = prevWasmBytes;
        if (prevLoadPy) api.loadPythonModule = prevLoadPy; else delete api.loadPythonModule;
        delete api.packFiles;
      }
    }

    if (kind === 'py') {
      const bridge = makeBridge(manifest.id, api);
      const pack = await loadPythonModule(new TextDecoder().decode(bytes), null, bridge);
      await pack.activate(api);
      return { mod: { activate: pack.activate, call: pack.call, dispose: pack.dispose, bridge: pack.bridge }, manifest, bytes, api, bridge: pack.bridge };
    }

    const mod = await importJsText(new TextDecoder().decode(bytes));
    if (mod && typeof mod.activate === 'function') await mod.activate(api);
    return { mod, manifest, bytes, api };
  })().catch((e) => {
    // The screen only shows the message; the console keeps the stack.
    try { console.error('[module ' + id + '] ' + (e && e.message ? e.message : e)); } catch {}
    throw e;
  });
  cache.set(id, task);
  task.catch(() => cache.delete(id));
  return task;
}

// Start every installed third-party module (not the built-ins, which load on
// first use). Failures are logged and skipped; the game still boots.
export async function loadInstalledModules() {
  const mods = await listModules().catch(() => []);
  const started = [];
  for (const m of mods) {
    if (BUILTIN_IDS.has(m.id)) continue;
    try {
      await loadModule(m.id);
      started.push(m.id);
    } catch (e) {
      console.warn('[mcjs-mod] could not start installed module ' + m.id + ':', e && e.message ? e.message : e);
    }
  }
  return started;
}

// The api handed to third-party modules (guide: docs/MODULES.md). One
// singleton, augmented to api v2, so screens registered by built-in modules
// stay openable from the menus.
let apiSingleton = null;
export function moduleApi() {
  if (apiSingleton) return apiSingleton;
  const api = baseApiObject();
  apiSingleton = api;
  augmentApi(api, {
    id: 'core',
    shared: (typeof window !== 'undefined' && window.__mcShared) || null,
    setRenderer: setRendererForApi,
  });
  return api;
}

function baseApiObject() {
  const api = {
    version: 1,
    game: () => globalThis.game || null,
    platform: () => platform(),
    // Announce a new screen factory: api.registerScreen('my-screen', (game, parent) => ...)
    registerScreen(name, factory) { (api._screens ||= {})[name] = factory; },
    openScreen(name, ...args) {
      const f = api._screens && api._screens[name];
      if (!f) throw new Error('No such module screen: ' + name);
      const g = globalThis.game;
      if (!g) throw new Error('Game is not running yet');
      g.screens.open(f(g, ...args));
    },
    // Run code when the game world starts / stops.
    onWorldStart(fn) { (api._worldStart ||= []).push(fn); },
    onWorldStop(fn) { (api._worldStop ||= []).push(fn); },
  };
  return api;
}

// A per-module api v2 object: own storage namespace (mcjs.mod.<id>.*) and
// log prefix, but the same screen registry and world hooks as the singleton.
function perModuleApi(id) {
  const single = moduleApi();
  const api = baseApiObject();
  api._screens = single._screens ||= {};
  api._worldStart = single._worldStart ||= [];
  api._worldStop = single._worldStop ||= [];
  augmentApi(api, {
    id,
    shared: (typeof window !== 'undefined' && window.__mcShared) || null,
    setRenderer: setRendererForApi,
  });
  return api;
}

export function callWorldStart() {
  const api = apiSingleton;
  if (api && api._worldStart) for (const fn of api._worldStart) { try { fn(api); } catch (e) { console.warn('module world-start hook', e); } }
  // Mod API v1 event, from the one place a world start is announced.
  try { emitModEvent('world:load', { game: globalThis.game || null, world: (globalThis.game && globalThis.game.world) || null }); } catch {}
}

export function callWorldStop() {
  const api = apiSingleton;
  if (api && api._worldStop) for (const fn of api._worldStop) { try { fn(api); } catch (e) { console.warn('module world-stop hook', e); } }
  // Mod API v1 event, from the one place a world stop is announced.
  try { emitModEvent('world:save', { game: globalThis.game || null, world: (globalThis.game && globalThis.game.world) || null }); } catch {}
}

// Human size for the Modules screen ('1.2 MB', '0 B').
export function fmtSize(n) {
  if (!n) return '0 B';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
