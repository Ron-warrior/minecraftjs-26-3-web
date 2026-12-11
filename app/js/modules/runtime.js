// Module runtime: loads optional parts of the game (singleplayer, multiplayer,
// sound files, third-party modules) on first use, from the network or from a
// file the user picked. Loaded module code is cached in IndexedDB so it runs
// offline after the first download. Hosted builds load modules from files
// next to the page; the single-file build loads them from moduleBase (a
// GitHub Pages / CDN URL the build embeds).
import { platform } from '../platform/platform.js';

export const MODULE_PREFIX = 'mods/';

const cache = new Map(); // id -> Promise<{ mod, bytes, manifest }>

function store() {
  try { return platform().files; } catch { return null; }
}

function kvKeys() {
  try {
    const kv = window.MCRoot && window.MCRoot.kv;
    return kv && kv.mcAssets ? kv.mcAssets.keys() : null;
  } catch { return null; }
}

// Installed module ids from the files store (names under mods/).
export async function listInstalled() {
  const f = store();
  if (!f) return [];
  const names = await f.list(MODULE_PREFIX).catch(() => []);
  return names.map((n) => n.slice(MODULE_PREFIX.length)).filter((n) => n.endsWith('.js') && !n.includes('/'));
}

export async function isInstalled(id) {
  return (await listInstalled()).includes(id + '.js');
}

// Size in bytes of a stored module, or 0 when absent.
export async function installedBytes(id) {
  const f = store();
  if (!f) return 0;
  const b = await f.get(MODULE_PREFIX + id + '.js').catch(() => null);
  return b ? b.length : 0;
}

// Read the manifest of a stored module without running its code.
export async function installedManifest(id) {
  const f = store();
  if (!f) return null;
  const b = await f.get(MODULE_PREFIX + id + '.js').catch(() => null);
  return b ? parseManifest(b) : null;
}

// Every stored module with its manifest (for the Modules screen).
export async function listModules() {
  const ids = await listInstalled();
  const out = [];
  for (const file of ids) {
    const id = file.slice(0, -3);
    const [manifest, size] = await Promise.all([installedManifest(id), installedBytes(id)]);
    out.push({ id, manifest, size });
  }
  return out;
}

// Module file bytes: stored copy first, then the network (same folder in the
// hosted build, moduleBase + id + '.js' in the single-file build), then the
// in-file inline registry (embedded modules in one html file).
async function fetchModuleBytes(id, onProgress) {
  const f = store();
  if (f) {
    const hit = await f.get(MODULE_PREFIX + id + '.js').catch(() => null);
    if (hit) return hit;
  }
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
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Module file not found (${res.status}): ${url}`);
  const total = Number(res.headers.get('content-length') || 0);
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
// The runtime never runs code before this parses. Throws on a bad file.
export function parseManifest(bytes) {
  const text = new TextDecoder().decode(bytes.subarray(0, 8192));
  const m = /^\/\/mcjs-module\s+(\{.*\})/.exec(text);
  if (!m) throw new Error('Not a MinecraftJS module (no //mcjs-module manifest)');
  let j;
  try { j = JSON.parse(m[1]); } catch { throw new Error('Bad module manifest (invalid JSON)'); }
  if (!j.id || typeof j.id !== 'string') throw new Error('Bad module manifest (no id)');
  if (j.core && !/^core@\d+$/.test(j.core)) throw new Error('Bad module manifest (bad core version)');
  return {
    id: j.id,
    name: j.name || j.id,
    version: String(j.version || '1'),
    core: j.core || null,
    entry: j.entry || j.id,
    description: j.description || '',
  };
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
      throw new Error(`Module ${manifest.id} needs ${manifest.core}, this build is ${core}`);
    }
  });
}

// Save raw module bytes under an id. Returns the manifest. Does not run code.
export async function installBytes(id, bytes) {
  const manifest = parseManifest(bytes);
  if (manifest.id !== id) throw new Error(`Module id mismatch: file says ${manifest.id}, expected ${id}`);
  await checkCore(manifest);
  const f = store();
  if (!f) throw new Error('Module storage unavailable');
  await f.put(MODULE_PREFIX + id + '.js', bytes);
  cache.delete(id);
  return manifest;
}

// Remove a stored module. Returns true when something was removed.
export async function uninstall(id) {
  const f = store();
  if (!f) return false;
  const had = await isInstalled(id);
  await f.delete(MODULE_PREFIX + id + '.js').catch(() => {});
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
    'export const platform=S.platform,tr=S.tr,Screen=S.Screen,TitleScreen=S.TitleScreen,ConfirmScreen=S.ConfirmScreen,DownloadingTerrainScreen=S.DownloadingTerrainScreen,Button=S.Button,TextField=S.TextField,Slider=S.Slider,SlotList=S.SlotList,ListOf=S.ListOf,Reader=S.Reader,Writer=S.Writer,TAG=S.TAG,nbt=S.nbt,simplify=S.simplify,C=S.C,decodePacket=S.decodePacket,MODERN_PROTOCOL=S.MODERN_PROTOCOL,createModernSession=S.createModernSession,handleModernLoginPacket=S.handleModernLoginPacket,handleModernConfigPacket=S.handleModernConfigPacket,parseAddress=S.parseAddress,isEaglerAddress=S.isEaglerAddress,formatAddress=S.formatAddress,parseProxyUrl=S.parseProxyUrl,proxyHttpBase=S.proxyHttpBase,decodeBase64=S.decodeBase64,JavaRandom=S.JavaRandom,Cfb8=S.Cfb8,serverHash=S.serverHash,rsaEncrypt=S.rsaEncrypt,decodePng=S.decodePng,decodeUtf8=S.decodeUtf8,encodeUtf8=S.encodeUtf8,nameUuid=S.nameUuid,md5Bytes=S.md5Bytes,Inventory=S.Inventory,ContainerWindow=S.ContainerWindow,copy=S.copy,craftResult=S.craftResult,bannerItem=S.bannerItem,bannerBaseOf=S.bannerBaseOf,bannerPatternsOf=S.bannerPatternsOf,fwFlightOf=S.fwFlightOf,shulkerItem=S.shulkerItem,shulkerSlotsOf=S.shulkerSlotsOf,getPotionEffects=S.getPotionEffects,pairs=S.pairs,blocks=S.blocks,initBlocks=S.initBlocks,getBiome263=S.getBiome263,getBiome263ByName=S.getBiome263ByName,blockForState=S.blockForState,defaultState263=S.defaultState263,initBlocks263=S.initBlocks263,isAir263=S.isAir263,isSolidRender263=S.isSolidRender263,properties263=S.properties263,stateWith263=S.stateWith263,valueOfState263=S.valueOfState263,inflate=S.inflate,deflate=S.deflate,mcrsSync=S.mcrsSync,blockDefs=S.blocks,regBlocks=S.blocks,SLAB_PAIRS=S.pairs;\n';
  _sharedBlobUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  return _sharedBlobUrl;
}

function rewriteSharedImports(text) {
  if (!text.includes('__mc_shared__')) return text;
  return text.split('__mc_shared__').join(sharedBlobUrl());
}

// Load a module: fetch (or read the stored copy), parse and check the
// manifest, run the code once, return its exports. Concurrent calls share
// one load. Third-party modules get the api object (host, game hooks);
// built-in modules are plain bundles whose code registers on the api.
export async function loadModule(id, onProgress) {
  if (cache.has(id)) return cache.get(id);
  const task = (async () => {
    const bytes = await fetchModuleBytes(id, onProgress);
    const manifest = parseManifest(bytes);
    await checkCore(manifest);
    const text = rewriteSharedImports(new TextDecoder().decode(bytes));
    const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
    try {
      const mod = await import(url);
      return registerModule(id, manifest, bytes, mod);
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  cache.set(id, task);
  task.catch(() => cache.delete(id));
  return task;
}

function registerModule(id, manifest, bytes, mod) {
  const api = moduleApi();
  if (mod && typeof mod.activate === 'function') mod.activate(api);
  // Built-in bundles register themselves through the api instead; either way
  // the loaded exports stay available to callers.
  return { mod, manifest, bytes, api };
}

// The api handed to third-party modules (guide: docs/MODULES.md).
let apiSingleton = null;
export function moduleApi() {
  if (apiSingleton) return apiSingleton;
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
  apiSingleton = api;
  return api;
}

export function callWorldStart() {
  const api = apiSingleton;
  if (api && api._worldStart) for (const fn of api._worldStart) { try { fn(api); } catch (e) { console.warn('module world-start hook', e); } }
}

export function callWorldStop() {
  const api = apiSingleton;
  if (api && api._worldStop) for (const fn of api._worldStop) { try { fn(api); } catch (e) { console.warn('module world-stop hook', e); } }
}

// Human size for the Modules screen ('1.2 MB', '0 B').
export function fmtSize(n) {
  if (!n) return '0 B';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
