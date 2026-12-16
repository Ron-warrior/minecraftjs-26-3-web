// Title-screen singleplayer warmup.
//
// The singleplayer module normally loads only when the player clicks
// Singleplayer, and LocalServer.start() then builds the Rust sim core, parses
// the 26.3 datapack, builds the 26.3 generator and boots the decoration worker
// pool. Those costs do not depend on the player's click, so this module starts
// them in the background while the title screen is showing.
//
// It guesses one candidate (the newest world from the index, or a fixed default
// seed when there is no world yet), prepares a real LocalServer up to the point
// just before login/streaming, and keeps it per page. When the player starts
// that same world, claimWarmServer() hands the prepared instance to
// screens.playWorld(), whose LocalServer.start() skips the already-done setup.
// Any mismatch, cancellation, low-memory device or error falls back to the
// exact old path: a fresh LocalServer started after the click.
//
// This file owns no world data and changes no generator or save format.
import { LocalServer, normalizeWorldOptions } from './server.js';
import { Mobs } from './mobs.js';
import { generatorForSave } from './generator-choice.js';
import { seedString } from './random.js';
import { SpawnCache, spawnCacheSignature } from './spawn-cache.js';

const INDEX_KEY = '__index';
const DEFAULT_SEED = 0;
const MIN_DEVICE_MEMORY_GB = 2;
const MIN_HEAP_LIMIT_BYTES = 512 * 1024 * 1024;

const now = () => {
  try { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }
  catch { return Date.now(); }
};

// The fixed default candidate used when the world list is empty (or a caller
// asks for a specific seed before any world exists). Same shape as a world
// index entry, so LocalServer's normal normalization applies.
export const WARM_DEFAULT_META = Object.freeze({
  key: '__warm_default__',
  folder: 'Warmup',
  name: 'Warmup',
  seed: DEFAULT_SEED,
  gameMode: 'survival',
  difficulty: 2,
  hardcore: false,
  allowCheats: false,
  generateStructures: true,
  worldType: 'default',
  generatorOptions: '',
  bonusChest: false,
  rules: {},
  experiments: [],
  dataPacks: ['vanilla'],
});

let state = newState('idle');
let runSeq = 0;

function newState(phase) {
  return {
    phase,
    runId: 0,
    startedAt: null,
    readyAt: null,
    adoptedAt: null,
    cancelledAt: null,
    failedAt: null,
    totalMs: null,
    error: null,
    reason: '',
    candidate: null,
    server: null,
    promise: null,
    timings: {},
    memoryOk: true,
    workers: 0,
    generator: null,
    _candidatePromise: null,
    _resolveCandidate: null,
  };
}

// Low-memory guard: a device that reports 2 GB of RAM or less, or a JS heap
// cap under 512 MB, keeps today's on-demand path instead of holding a second
// generator, worker pool and spawn chunks during the title screen. This is
// the same gate the spawn cache and background pregen use.
export function warmMemoryOK(env = globalThis) {
  try {
    const nav = env && env.navigator;
    const dm = nav && Number(nav.deviceMemory);
    if (Number.isFinite(dm) && dm > 0 && dm <= MIN_DEVICE_MEMORY_GB) return false;
    const pm = env && env.performance && env.performance.memory;
    const limit = pm && Number(pm.jsHeapSizeLimit);
    if (Number.isFinite(limit) && limit > 0 && limit < MIN_HEAP_LIMIT_BYTES) return false;
  } catch {}
  return true;
}

// Read just the world index from the same kv store screens.js uses.
export async function readWarmIndex(kv) {
  if (!kv || typeof kv.get !== 'function') return [];
  try {
    const v = await kv.get(INDEX_KEY);
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

// Newest-played first, matching screens.sortWorlds without importing screens.
function newestFirst(list) {
  return (Array.isArray(list) ? list.slice() : []).sort((a, b) => ((b && b.updated) || 0) - ((a && a.updated) || 0));
}

// Pick the candidate world: newest entry from the index and its save, or the
// fixed default seed. Never throws; a broken store simply means "default".
export async function selectWarmCandidate(root, opts = {}) {
  const kv = opts.kv || (root && root.kv && root.kv.spWorlds) || null;
  if (opts.entry && typeof opts.entry === 'object') {
    const entry = { ...opts.entry };
    const saved = opts.saved !== undefined ? opts.saved : (kv ? await safeGet(kv, entry.key) : null);
    return { kind: 'entry', entry, saved, kv };
  }
  if (opts.meta && typeof opts.meta === 'object') {
    const entry = { ...WARM_DEFAULT_META, ...opts.meta };
    const saved = opts.saved !== undefined ? opts.saved : (entry.key && kv ? await safeGet(kv, entry.key) : null);
    return { kind: 'custom', entry, saved, kv };
  }
  const list = newestFirst(await readWarmIndex(kv));
  const last = list.find((e) => e && e.key);
  if (last && kv) {
    const saved = await safeGet(kv, last.key);
    if (saved) return { kind: 'last-world', entry: { ...last }, saved, kv };
  }
  const seed = opts.defaultSeed !== undefined ? opts.defaultSeed : DEFAULT_SEED;
  const entry = { ...WARM_DEFAULT_META, seed };
  return { kind: 'default', entry, saved: null, kv };
}

async function safeGet(kv, key) {
  try { return await kv.get(key); } catch { return null; }
}

// Compact, stable fingerprint of a save object. We do not need to hash the big
// base64 blobs; their lengths plus the scalar metadata catch any change made
// between the title warmup and the player's click. Regions are listed by name
// and encoded length, sorted for deterministic output.
export function savedFingerprint(saved) {
  if (!saved || typeof saved !== 'object') return 'new';
  const regions = saved.regions && typeof saved.regions === 'object' ? saved.regions : null;
  const rk = regions ? Object.keys(regions).sort().map((k) => k + ':' + String(regions[k] || '').length).join(',') : '';
  const edits = saved.edits && typeof saved.edits === 'object' ? Object.keys(saved.edits).sort().join(',') : '';
  const sp = saved.spawn && typeof saved.spawn === 'object'
    ? [Math.round(saved.spawn.x || 0), Math.round(saved.spawn.y || 0), Math.round(saved.spawn.z || 0)].join(',') : '';
  return [
    saved.saveN || 0,
    saved.savedChunks || 0,
    saved.generator || '',
    saved.gameMode ?? '',
    saved.difficulty ?? '',
    saved.hardcore === undefined ? '' : (saved.hardcore ? 1 : 0),
    saved.allowCheats === undefined ? '' : (saved.allowCheats ? 1 : 0),
    saved.generateStructures === undefined ? '' : (saved.generateStructures ? 1 : 0),
    saved.worldType || '',
    saved.generatorOptions || '',
    sp,
    String(saved.levelDat || '').length,
    rk,
    edits,
  ].join('|');
}

// Normalized world-option fingerprint for matching an index entry on click.
// Ignores fields that change without changing the world (name, updated,
// folder), so the play stamp in SingleplayerScreen.play does not cause a miss.
export function entrySignature(entry) {
  const n = normalizeWorldOptions(entry || {});
  return JSON.stringify({
    seed: seedString(n.seed),
    gameMode: n.gameMode,
    difficulty: n.difficulty,
    hardcore: n.hardcore,
    allowCheats: n.allowCheats,
    generateStructures: n.generateStructures,
    worldType: n.worldType,
    generatorOptions: n.generatorOptions,
    bonusChest: n.bonusChest,
    experiments: n.experiments,
    dataPacks: n.dataPacks,
    rules: n.rules,
  });
}

function candidateMatches(candidate, entry, saved) {
  if (!candidate || !entry) return false;
  const fp = savedFingerprint(saved);
  if (candidate.savedFp !== fp) return false;
  if (candidate.entrySig !== entrySignature(entry)) return false;
  // A warmed fresh world (no save yet) can be adopted by any new world with
  // identical seed/options, even though its key is created on click. A warmed
  // saved world must be the same key (and its fingerprint already matched).
  if (fp === 'new') return true;
  return candidate.key === entry.key;
}

// Install an instance-only fast path: LocalServer.start() keeps its exact
// order and side effects, but the phases already completed during the title
// are not repeated. No server.js edit is required. If the save or state does
// not match what was warmed, each wrapper falls through to the original.
function installAdoptionFastPath(server) {
  if (server._warmFastPathInstalled) return;
  server._warmFastPathInstalled = true;
  const orig = server._warmOrig = {
    initSimCore: server.initSimCore,
    enableGen263: server.enableGen263,
    startGen263Worker: server.startGen263Worker,
    startGenWorker: server.startGenWorker,
    loadSaved: server.loadSaved,
  };
  const prep = () => server._warmPrepared || {};
  server.initSimCore = async function (...args) {
    const p = prep();
    if (p.simCore) return;
    return orig.initSimCore.apply(this, args);
  };
  server.enableGen263 = async function (...args) {
    const p = prep();
    if (p.gen263Failed) return false;
    if (p.gen263 && this.gen263) return true;
    return orig.enableGen263.apply(this, args);
  };
  server.startGen263Worker = async function (...args) {
    const p = prep();
    if (p.gen263Workers && (this.genWorkers || []).some(Boolean)) return true;
    return orig.startGen263Worker.apply(this, args);
  };
  server.startGenWorker = async function (...args) {
    const p = prep();
    if (p.legacyWorkers && (this.genWorkers || []).some(Boolean)) return true;
    return orig.startGenWorker.apply(this, args);
  };
  server.loadSaved = function (savedArg) {
    const p = prep();
    if (p.loaded && savedFingerprint(savedArg) === p.savedFp) return;
    return orig.loadSaved.apply(this, arguments);
  };
}

function cleanupServer(server) {
  if (!server) return;
  if (server.running) return; // never touch an adopted/live server
  try { if (typeof server.stopGenWorker === 'function') server.stopGenWorker(); } catch {}
  // For bundled 1.8 builds stopGenWorker is the shared pool terminator too.
  try {
    if (typeof window !== 'undefined') {
      if (window.localServer === server) window.localServer = null;
      if (window.mcjsserver === server.testApi) window.mcjsserver = null;
      if (window.mcserver === server.testApi) window.mcserver = null;
    }
  } catch {}
}

function statusSnapshot() {
  const s = state;
  return {
    phase: s.phase,
    ready: s.phase === 'ready',
    adopted: s.phase === 'adopted',
    startedAt: s.startedAt,
    readyAt: s.readyAt,
    adoptedAt: s.adoptedAt,
    cancelledAt: s.cancelledAt,
    failedAt: s.failedAt,
    totalMs: s.totalMs,
    timings: { ...s.timings },
    candidate: s.candidate ? { ...s.candidate } : null,
    workers: s.workers,
    generator: s.generator,
    memoryOk: s.memoryOk,
    error: s.error,
    reason: s.reason,
    pregen: s.pregen ? { ...s.pregen } : null,
    cacheLoad: s.cacheLoad ? { ...s.cacheLoad } : null,
    running: !!(s.server && s.server.running),
  };
}

// Public status for measurements/tests: JSON-safe, no server reference.
export function warmStatus() {
  return statusSnapshot();
}

export function isWarmReady() {
  return state.phase === 'ready' && !!state.server;
}

function isStale(runId) {
  return runId !== runSeq || state.phase === 'cancelled';
}

// Start (or return the in-flight) title warmup. It never rejects: errors mark
// the status and return it, so the title and the normal play path are never
// blocked by an optional speed-up.
export async function startTitleWarmup(game, opts = {}) {
  const g = game || (typeof globalThis !== 'undefined' ? globalThis.game : null);
  if (!g || !g.assets || !g.assets.data) {
    state = newState('skipped-no-game');
    return statusSnapshot();
  }
  if (g.inWorld) {
    state = newState('skipped-in-world');
    return statusSnapshot();
  }
  if (state.phase === 'ready' || state.phase === 'adopted') return statusSnapshot();
  if (state.phase === 'preparing' && state.promise) return state.promise;

  const root = opts.root || (typeof window !== 'undefined' && window.MCRoot) || {};
  const okMem = opts.ignoreMemoryGuard ? true : warmMemoryOK();
  if (!okMem) {
    state = newState('skipped-low-memory');
    state.memoryOk = false;
    state.reason = 'low-memory-device';
    return statusSnapshot();
  }

  const runId = ++runSeq;
  const st = newState('preparing');
  st.runId = runId;
  st.startedAt = now();
  st.memoryOk = true;
  st.timings.startedAt = st.startedAt;
  st._candidatePromise = new Promise((resolve) => { st._resolveCandidate = resolve; });
  state = st;

  st.promise = (async () => {
    let srv = null;
    try {
      const t0 = now();
      const pick = await selectWarmCandidate(root, opts);
      if (isStale(runId)) return statusSnapshot();
      st.timings.resolveMs = Math.round((now() - t0) * 10) / 10;
      const entry = pick.entry;
      const saved = pick.saved;
      st.candidate = {
        kind: pick.kind,
        key: entry.key || null,
        name: entry.name || null,
        seed: seedString(entry.seed),
        worldType: entry.worldType || 'default',
        entrySig: entrySignature(entry),
        savedFp: savedFingerprint(saved),
        saved: !!saved,
      };
      if (st._resolveCandidate) { st._resolveCandidate(st.candidate); st._resolveCandidate = null; }
      const kv = pick.kv || opts.kv || (root && root.kv && root.kv.spWorlds) || null;

      const tCtor = now();
      srv = new LocalServer(g, {
        root,
        kv,
        worldKey: entry.key || null,
        meta: entry,
      });
      srv._warmPrepared = {
        savedFp: st.candidate.savedFp,
        entrySig: st.candidate.entrySig,
        loaded: false,
        simCore: false,
        gen263: false,
        gen263Failed: false,
        gen263Workers: false,
        legacyWorkers: false,
      };
      st.server = srv;
      st.timings.constructMs = Math.round((now() - tCtor) * 10) / 10;
      if (isStale(runId)) { cleanupServer(srv); return statusSnapshot(); }

      // Same state setup LocalServer.start() does first, without touching the
      // client connection or calling g.reset() while the menu is on screen.
      // loadSaved() seeds per-dimension pending mobs into this.mobs, so the
      // mob manager must exist first (start() keeps it on adoption).
      const tLoad = now();
      srv.mobs = new Mobs(srv);
      srv._warmPrepared.mobsReady = true;
      srv.loadSaved(saved);
      srv._warmPrepared.loaded = true;
      st.timings.loadSavedMs = Math.round((now() - tLoad) * 10) / 10;
      if (isStale(runId)) { cleanupServer(srv); return statusSnapshot(); }

      const tSim = now();
      await srv.initSimCore();
      if (isStale(runId)) { cleanupServer(srv); return statusSnapshot(); }
      srv._warmPrepared.simCore = true;
      st.timings.simCoreMs = Math.round((now() - tSim) * 10) / 10;

      // Console API is available during warmup, same as start() before the
      // spawn ring streams.
      srv.installTestApi();

      srv.generator = generatorForSave(saved);
      const tGen = now();
      if (srv.generator === '263') {
        const genOk = await srv.enableGen263();
        if (isStale(runId)) { cleanupServer(srv); return statusSnapshot(); }
        if (genOk) {
          srv._warmPrepared.gen263 = true;
        } else {
          srv._warmPrepared.gen263Failed = true;
          srv.generator = 'legacy';
          srv._warmGenError = srv.gen263Error || 'load failed';
        }
      }
      st.generator = srv.generator;
      st.timings.gen263Ms = Math.round((now() - tGen) * 10) / 10;
      if (isStale(runId)) { cleanupServer(srv); return statusSnapshot(); }

      const tWorkers = now();
      if (srv.generator === '263') {
        const wkOk = await srv.startGen263Worker();
        if (isStale(runId)) { cleanupServer(srv); return statusSnapshot(); }
        if (wkOk) srv._warmPrepared.gen263Workers = true;
        else {
          // Match start(): no decoration worker -> near-field sync fallback.
          srv.exactSync = true;
        }
      } else {
        const wkOk = await srv.startGenWorker();
        if (isStale(runId)) { cleanupServer(srv); return statusSnapshot(); }
        if (wkOk) srv._warmPrepared.legacyWorkers = true;
      }
      st.timings.workersMs = Math.round((now() - tWorkers) * 10) / 10;
      st.generator = srv.generator;
      st.workers = (srv.genWorkers || []).filter(Boolean).length;

      // Same spawn selection start() does before login for a fresh 26.3
      // world. Saved worlds keep the spawn restored by loadSaved().
      if (!saved && srv.generator === '263' && srv.gen && typeof srv.gen.findSpawn === 'function') {
        srv.spawn = srv.gen.findSpawn();
      }
      if (isStale(runId)) { cleanupServer(srv); return statusSnapshot(); }

      // Load any matching spawn cache before the title is ready. This is a
      // small IndexedDB read and only fills missing chunks; saved chunks win.
      if (srv.generator === '263' && !srv._spawnCacheLoaded) {
        srv._spawnCacheLoaded = true;
        const tCache = now();
        try { st.cacheLoad = await srv.loadSpawnCache(); } catch {}
        st.timings.cacheLoadMs = Math.round((now() - tCache) * 10) / 10;
        if (isStale(runId)) { cleanupServer(srv); return statusSnapshot(); }
      }

      // Mark ready BEFORE the background spawn pre-generation so a click
      // never waits for title-time chunk generation to finish; the live
      // start() joins the in-flight pregen promise if it is still running.
      installAdoptionFastPath(srv);
      srv._warmPrepared.ready = true;
      srv._warmPrepared.adopted = false;
      st.server = srv;
      st.readyAt = now();
      st.totalMs = Math.round((st.readyAt - st.startedAt) * 10) / 10;
      st.timings.totalMs = st.totalMs;
      st.phase = 'ready';
      if (opts.pregen === true || opts.spawnRadius > 0) {
        const radius = Math.max(0, Math.min(2, Math.floor(Number(opts.spawnRadius ?? 2) || 0)));
        const coreRadius = Math.min(1, radius);
        const tPre = now();
        st.pregen = { ok: null, running: true, radius, cache: false };
        // Cache the spawn ring for both fresh and resumed 26.3 worlds: the
        // resumed save may carry no region chunks, so the next resume can load
        // the ring from the cache instead of regenerating it during the title.
        const cache = srv.generator === '263' ? new SpawnCache({ root, kv: pick.kv }) : null;
        const sig = cache ? spawnCacheSignature({
          seed: srv.seed, generator: '263', worldType: srv.worldType || 'default',
          generatorOptions: srv.generatorOptions || '', generateStructures: srv.generateStructures !== false,
        }) : null;
        const timeoutMs = Math.min(60000, Number(opts.pregenTimeoutMs) || 45000);
        const genRing = async (ring) => {
          if (cache) {
            const res = await cache.prewarm(srv, { signature: sig, radius: ring, fast: true, timeoutMs });
            return { ...(res || {}), cache: true };
          }
          if (srv.generator === '263') {
            const n = await pregenSpawnArea(srv, ring, () => isStale(runId));
            return { ok: true, chunks: n, radius: ring };
          }
          return { ok: false, reason: 'legacy-generator' };
        };
        // Phase 1 (3x3 core) is what start() waits for before placing the
        // player so resolveSpawn has all neighbours; phase 2 fills the outer
        // spawn ring in the background and can keep running after adoption.
        srv._warmPregenCorePromise = genRing(coreRadius).catch((e) => ({
          ok: false, error: String((e && e.message) || e),
        }));
        srv._warmPregenPromise = srv._warmPregenCorePromise.then(async (coreRes) => {
          let res = coreRes;
          if (radius > coreRadius) res = await genRing(radius);
          st.timings.pregenMs = Math.round((now() - tPre) * 10) / 10;
          if (!isStale(runId)) st.pregen = { ...(res || {}), running: false, radius };
          return res;
        }).catch((e) => {
          const res = { ok: false, error: String((e && e.message) || e) };
          if (!isStale(runId)) st.pregen = { ...res, running: false, radius };
          return res;
        });
      }
      publishWarmApi();
      return statusSnapshot();
    } catch (e) {
      if (srv && !srv.running) cleanupServer(srv);
      if (st._resolveCandidate) { st._resolveCandidate(null); st._resolveCandidate = null; }
      if (state === st) {
        st.server = null;
        st.error = String((e && e.message) || e);
        st.failedAt = now();
        st.totalMs = st.startedAt ? Math.round((st.failedAt - st.startedAt) * 10) / 10 : null;
        st.phase = 'error';
      }
      return statusSnapshot();
    }
  })();

  return st.promise;
}

// Change the warm target (for example when the Create World screen gets a
// concrete seed/options, or the selected world changes). Cancels the old
// candidate and starts a new warmup. Never throws.
export async function retargetTitleWarmup(game, entry, saved, opts = {}) {
  cancelTitleWarmup('retarget');
  return startTitleWarmup(game, { ...opts, entry, saved });
}

// Optional helper: generate a square spawn area with the server's own streaming
// path. Kept separate from the warmup default so a caller can time it.
export async function pregenSpawnArea(server, radius = 1, isCancelled = () => false) {
  if (!server) return 0;
  const cx = Math.floor((server.spawn ? server.spawn.x : 0) / 16);
  const cz = Math.floor((server.spawn ? server.spawn.z : 0) / 16);
  if (typeof server.streamAround === 'function') {
    await server.streamAround(cx, cz, Math.max(0, radius | 0), server.generator === '263');
  }
  if (isCancelled()) return 0;
  return (server.chunks && server.chunks.size) || 0;
}

// Hand the warm server to screens.playWorld if the player picked the exact
// world/options/save that was warmed. If the warmup is still running for that
// candidate, wait for it (same work a cold start would repeat anyway). Any
// other world cancels the warmup and returns null, so start() builds a fresh
// LocalServer exactly as before.
export async function claimWarmServer(game, root, entry, saved) {
  const g = game || (typeof globalThis !== 'undefined' ? globalThis.game : null);
  if (!entry) { cancelTitleWarmup('no-entry'); return null; }
  const st = state;
  if (st.promise && st.phase === 'preparing') {
    // Wait only for candidate selection first: a different world must not wait
    // for the whole warmup before it can start cold.
    if (st._candidatePromise) { try { await st._candidatePromise; } catch {} }
    if (state !== st) return null;
    if (st.candidate && !candidateMatches(st.candidate, entry, saved)) {
      cancelTitleWarmup('different-world');
      return null;
    }
    if (st.phase === 'preparing') { try { await st.promise; } catch {} }
    if (state !== st) return null;
  }
  if (st.phase === 'error' || st.phase === 'skipped-low-memory' || st.phase === 'cancelled') {
    if (st.phase !== 'skipped-low-memory') cancelTitleWarmup('warm-not-ready');
    return null;
  }
  const srv = st.server;
  if (!srv || st.phase !== 'ready' || (g && srv.game !== g)) {
    if (st.phase === 'ready' || st.phase === 'preparing') cancelTitleWarmup('not-claimable');
    return null;
  }
  const candidate = st.candidate;
  if (!candidateMatches(candidate, entry, saved)) {
    cancelTitleWarmup('different-world');
    return null;
  }
  // A default/temporary candidate can be adopted by a new world whose key is
  // generated on click: retarget the server to the real world key and meta so
  // persist() writes the actual save entry, not the warm placeholder.
  if (entry.key) srv.worldKey = entry.key;
  if (root) srv.root = root;
  const rkv = (root && root.kv && root.kv.spWorlds) || null;
  if (rkv) srv.kv = rkv;
  srv.meta = { ...srv.meta, ...entry };
  installAdoptionFastPath(srv);
  srv._warmPrepared.adopted = true;
  st.phase = 'adopted';
  st.adoptedAt = now();
  st.timings.claimAt = st.adoptedAt;
  st.timings.clickToWarmReadyMs = st.readyAt ? Math.round((st.adoptedAt - st.readyAt) * 10) / 10 : null;
  st.server = null; // ownership moved to the live game; cancel must not stop it
  return srv;
}

// Cancel and release the warm candidate (navigation away, different world,
// page teardown, or an explicit fallback). Safe to call at any time.
export function cancelTitleWarmup(reason = 'cancelled') {
  runSeq++; // make any in-flight prepare stale at its next await
  const srv = state.server;
  state.server = null;
  if (srv && !srv.running) cleanupServer(srv);
  if (state.phase !== 'adopted') {
    state.phase = 'cancelled';
    state.reason = String(reason || 'cancelled');
    state.cancelledAt = now();
  }
  state.promise = null;
  return statusSnapshot();
}

// Expose the controller for measurements and browser tests. Nothing in the
// gameplay path depends on these globals.
function publishWarmApi() {
  const api = {
    status: warmStatus,
    startTitleWarmup,
    retargetTitleWarmup,
    claimWarmServer,
    cancelTitleWarmup,
    pregenSpawnArea,
  };
  try { if (typeof globalThis !== 'undefined') globalThis.__mcWarm = api; } catch {}
  try { if (typeof window !== 'undefined') window.mcjsWarm = api; } catch {}
}
publishWarmApi();

// For tests and integration probes only.
export const __test = {
  candidateMatches,
  newestFirst,
  newState,
  stateServer: () => state.server,
  reset() { runSeq++; const s = state.server; state.server = null; if (s && !s.running) cleanupServer(s); state = newState('idle'); },
};
