// Spawn-area chunk cache for 26.3 singleplayer worlds.
//
// The cache lives in the existing spWorlds KV store under its own key prefix
// (`__spawnCache:`). It never writes to a world save key and never changes the
// save format. Cached chunks are produced by the normal 26.3 generator/worker
// path through a LocalServer, then stored with the exact generator result:
// legacy sections, native 26.3 sections, biomes, structures, loot and spawn
// tables, and the fast/exact flag. On restore the caller passes each chunk to
// LocalServer.storeChunk only when that chunk is missing, so saved chunks in a
// resumed world always win and worldgen bytes stay identical.
//
// Everything here is best effort. A missing KV, low device memory, a corrupt
// record, a missing worker pool or any thrown error turns into a no-op result;
// the game then starts through the old path.

export const SPAWN_CACHE_PREFIX = '__spawnCache:';
export const CACHE_VERSION = 1;
export const DEFAULT_CACHE_RADIUS = 2; // 5x5 chunks, the 26.3 startup ring
export const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
export const DEFAULT_MAX_ENTRIES = 2;
export const DEFAULT_WARM_META = Object.freeze({
  seed: '0',
  generator: '263',
  worldType: 'default',
  generatorOptions: '',
  generateStructures: true,
});

const RECORD_KIND = 'spawn-cache';
const MAX_SECTIONS = 24;
const SECTION_CELLS = 4096;

const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });

function clampInt(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

// Short stable key for a signature. The full signature is stored in the record
// and checked on read, so a key collision can never load another seed's data.
function signatureHash(s) {
  let h1 = 2166136261 >>> 0;
  let h2 = 2246822519 >>> 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 3266489917) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

// Everything that can change generated terrain for a world. Keep this in sync
// with the 26.3 generator inputs; the version field invalidates old records
// whenever the cache layout or generator contract changes.
export function spawnCacheSignature(meta = {}) {
  const m = meta && meta.meta && typeof meta.meta === 'object' ? { ...meta, ...meta.meta } : (meta || {});
  const seed = m.seed === undefined || m.seed === null ? '0' : String(m.seed);
  const generator = String(m.generator || m.generatorKind || '263');
  const worldType = String(m.worldType || 'default');
  const generatorOptions = String(m.generatorOptions || '');
  const structures = m.generateStructures === false ? 0 : 1;
  return JSON.stringify([
    RECORD_KIND, CACHE_VERSION, generator, seed, worldType, generatorOptions, structures,
  ]);
}

export function spawnCacheKey(signature) {
  return SPAWN_CACHE_PREFIX + signatureHash(String(signature || ''));
}

// Default low-memory guard. Browsers expose deviceMemory in GiB on Chrome-like
// engines; performance.memory is a secondary hint. Unknown values keep the
// cache enabled.
export function defaultLowMemoryCheck() {
  try {
    const nav = globalThis.navigator;
    const dm = nav && Number(nav.deviceMemory);
    if (dm && dm <= 2) return true;
  } catch {}
  try {
    const pm = globalThis.performance && globalThis.performance.memory;
    if (pm && Number(pm.jsHeapSizeLimit) && Number(pm.jsHeapSizeLimit) < 512 * 1024 * 1024) return true;
  } catch {}
  return false;
}

function normalizeCenter(center) {
  if (!center) return null;
  if (Array.isArray(center)) return { cx: Math.trunc(Number(center[0])) || 0, cz: Math.trunc(Number(center[1])) || 0 };
  if (typeof center === 'object') {
    const cx = center.cx !== undefined ? center.cx : center.x;
    const cz = center.cz !== undefined ? center.cz : center.z;
    return { cx: Math.trunc(Number(cx)) || 0, cz: Math.trunc(Number(cz)) || 0 };
  }
  return null;
}

function sameCenter(a, b) {
  return !!a && !!b && a.cx === b.cx && a.cz === b.cz;
}

function normalizeSections(arr) {
  if (!Array.isArray(arr)) return null;
  const out = new Array(MAX_SECTIONS).fill(null);
  let any = false;
  for (let i = 0; i < Math.min(MAX_SECTIONS, arr.length); i++) {
    const s = arr[i];
    if (!s || typeof s.length !== 'number' || s.length !== SECTION_CELLS) continue;
    out[i] = s instanceof Uint16Array ? new Uint16Array(s) : Uint16Array.from(s);
    any = true;
  }
  return out;
}

function normalizeBiomes(b) {
  if (!b || typeof b.length !== 'number' || b.length < 256) return new Uint8Array(256);
  if (b instanceof Uint8Array && b.length === 256) return new Uint8Array(b);
  return Uint8Array.from(b.subarray ? b.subarray(0, 256) : b.slice(0, 256));
}

function normalizeBiomes263(b) {
  if (!b || typeof b.length !== 'number' || b.length < 1536) return null;
  return Uint8Array.from(b.subarray ? b.subarray(0, 1536) : b.slice(0, 1536));
}

function cloneValue(v) {
  if (v === null || v === undefined) return v;
  if (ArrayBuffer.isView(v)) return v.slice ? v.slice() : new v.constructor(v);
  if (Array.isArray(v)) return v.map(cloneValue);
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v)) out[k] = cloneValue(v[k]);
    return out;
  }
  return v;
}

// Readable plus compact size estimate. The cap is deliberately based on the
// typed arrays that dominate the record, with a small allowance for metadata.
function chunkBytes(rec) {
  let n = 256;
  for (const arr of [rec.sections, rec.sections263]) {
    if (!Array.isArray(arr)) continue;
    for (const s of arr) if (s && s.byteLength) n += s.byteLength + 8;
  }
  if (rec.biomes && rec.biomes.byteLength) n += rec.biomes.byteLength;
  try {
    n += JSON.stringify({
      structures: rec.structures || null,
      chestLoot: rec.chestLoot || null,
      spawns: rec.spawns || null,
      tileLoot: rec.tileLoot || null,
      spawners: rec.spawners || null,
    }).length;
  } catch { n += 512; }
  return n;
}

function normalizeS2Stats(v) {
  if (!v || typeof v !== 'object') return null;
  return {
    chunks: Math.max(0, v.chunks | 0),
    placed: Math.max(0, v.placed | 0),
    blocks: Math.max(0, v.blocks | 0),
    starts: Math.max(0, v.starts | 0),
  };
}

// Turn one server generator result (`g`) into a plain structured-clone record.
// Only the fields LocalServer.storeChunk consumes are kept.
export function serializeSpawnChunk(cx, cz, g) {
  if (!g || typeof g !== 'object') return null;
  const sections = normalizeSections(g.sections);
  const native = normalizeSections(g.sections263 || g.sectionsNative || (g.stateFormat === 'mc263' ? g.sections : null));
  const legacyOk = sections && sections.some(Boolean);
  const nativeOk = native && native.some(Boolean);
  if (!legacyOk && !nativeOk) return null;
  const rec = {
    cx: Math.trunc(Number(cx)) || 0,
    cz: Math.trunc(Number(cz)) || 0,
    sections: legacyOk && !nativeOk ? sections : null,
    sections263: nativeOk ? native : null,
    biomes: normalizeBiomes(g.biomes),
    biomes263: normalizeBiomes263(g.biomes263),
    minY: Number.isFinite(g.minY) ? g.minY : undefined,
    height: Number.isFinite(g.height) ? g.height : undefined,
    stateFormat: nativeOk ? 'mc263' : undefined,
    structures: cloneValue(g.structures || { starts: {}, References: {} }),
    chestLoot: cloneValue(g.chestLoot || []),
    spawns: cloneValue(g.spawns || []),
    tileLoot: cloneValue(g.tileLoot || []),
    spawners: cloneValue(g.spawners || []),
    fast: !!g.fast,
  };
  // Per-chunk structures2 contribution, so restored exact chunks still count
  // in genStats after a cache hit without regenerating them. Optional: old
  // records lack it and their exact chunks are re-decorated once on load.
  const s2 = normalizeS2Stats(g.s2Chunk || g.s2);
  if (s2) rec.s2 = s2;
  return rec;
}

function isValidChunkRecord(r) {
  if (!r || typeof r !== 'object') return false;
  if (!Number.isFinite(r.cx) || !Number.isFinite(r.cz)) return false;
  if (Math.abs(r.cx) > 1e6 || Math.abs(r.cz) > 1e6) return false;
  const legacy = normalizeSections(r.sections);
  const native = normalizeSections(r.sections263 || r.nativeSections || null);
  if (!(legacy && legacy.some(Boolean)) && !(native && native.some(Boolean))) return false;
  if (r.biomes && typeof r.biomes.length !== 'number') return false;
  if (r.biomes263 && typeof r.biomes263.length !== 'number') return false;
  return true;
}

// Convert a stored record into the `g` object LocalServer.storeChunk takes.
function chunkFromRecord(r) {
  const sections = normalizeSections(r.sections);
  const native = normalizeSections(r.sections263 || r.nativeSections || null);
  const legacyOk = !!(sections && sections.some(Boolean));
  const nativeOk = !!(native && native.some(Boolean));
  if (!legacyOk && !nativeOk) return null;
  return {
    cx: Math.trunc(r.cx), cz: Math.trunc(r.cz),
    g: {
      sections: legacyOk ? sections : null,
      sections263: nativeOk ? native : null,
      biomes: normalizeBiomes(r.biomes),
      biomes263: normalizeBiomes263(r.biomes263),
      minY: Number.isFinite(r.minY) ? r.minY : undefined,
      height: Number.isFinite(r.height) ? r.height : undefined,
      stateFormat: nativeOk ? 'mc263' : undefined,
      structures: cloneValue(r.structures || { starts: {}, References: {} }),
      chestLoot: cloneValue(r.chestLoot || []),
      spawns: cloneValue(r.spawns || []),
      tileLoot: cloneValue(r.tileLoot || []),
      spawners: cloneValue(r.spawners || []),
      fast: !!r.fast,
      s2Chunk: r.s2 ? normalizeS2Stats(r.s2) : null,
    },
    bytes: chunkBytes({
      sections, sections263: native, biomes: r.biomes, biomes263: r.biomes263,
      structures: r.structures, chestLoot: r.chestLoot, spawns: r.spawns,
      tileLoot: r.tileLoot, spawners: r.spawners,
    }),
  };
}

function validSignature(sig, generator) {
  try {
    const a = JSON.parse(sig);
    return Array.isArray(a) && a[0] === RECORD_KIND && a[1] === CACHE_VERSION &&
      (generator === undefined || a[2] === generator);
  } catch { return false; }
}

export class SpawnCache {
  constructor(opts = {}) {
    this.kv = opts.kv || (opts.root && opts.root.kv && opts.root.kv.spWorlds) || null;
    this.radius = clampInt(opts.radius, 0, 8, DEFAULT_CACHE_RADIUS);
    this.maxChunks = clampInt(opts.maxChunks, 1, 400, (2 * this.radius + 1) ** 2);
    this.maxBytes = clampInt(opts.maxBytes, 64 * 1024, 512 * 1024 * 1024, DEFAULT_MAX_BYTES);
    this.maxEntries = clampInt(opts.maxEntries, 1, 16, DEFAULT_MAX_ENTRIES);
    this.enabled = opts.enabled !== false;
    this.lowMemoryCheck = typeof opts.lowMemoryCheck === 'function' ? opts.lowMemoryCheck : defaultLowMemoryCheck;
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.prefix = opts.prefix || SPAWN_CACHE_PREFIX;
    this._lastReason = null;
  }

  _blocked() {
    if (!this.enabled) return 'disabled';
    if (!this.kv || typeof this.kv.get !== 'function' || typeof this.kv.set !== 'function') return 'no-storage';
    try { if (this.lowMemoryCheck()) return 'low-memory'; } catch { return 'low-memory'; }
    return null;
  }

  status() {
    return { enabled: !!this.enabled, hasKv: !!(this.kv && this.kv.get && this.kv.set), radius: this.radius, maxChunks: this.maxChunks, maxBytes: this.maxBytes, lastReason: this._lastReason };
  }

  // Load and validate a cache record. Never throws; returns {ok:false, reason}
  // for missing/corrupt/mismatched data. `opts.strictCenter` additionally
  // rejects a record generated for another spawn centre.
  async load(signature, opts = {}) {
    const blocked = this._blocked();
    if (blocked) { this._lastReason = blocked; return fail(blocked); }
    if (!signature || typeof signature !== 'string') return fail('no-signature');
    if (!validSignature(signature)) return fail('bad-signature');
    try {
      const raw = await this.kv.get(spawnCacheKey(signature));
      if (!raw || typeof raw !== 'object') return fail('empty');
      if (raw.kind !== RECORD_KIND || raw.version !== CACHE_VERSION) return fail('version');
      if (raw.signature !== signature) return fail('signature-mismatch');
      if (raw.generator !== '263') return fail('generator-mismatch');
      if (!Array.isArray(raw.chunks) || !raw.chunks.length || raw.chunks.length > 400) return fail('corrupt');
      const center = normalizeCenter(raw.center);
      const requested = normalizeCenter(opts.center);
      const chunks = [];
      let bytes = 0;
      let hasRequested = false;
      for (const r of raw.chunks) {
        if (!isValidChunkRecord(r)) continue;
        const c = chunkFromRecord(r);
        if (!c) continue;
        if (bytes + c.bytes > this.maxBytes) continue;
        bytes += c.bytes;
        chunks.push(c);
        if (requested && c.cx === requested.cx && c.cz === requested.cz) hasRequested = true;
        if (chunks.length >= this.maxChunks) break;
      }
      if (!chunks.length) return fail('corrupt');
      // The signature already keys the world (seed/options). A save's spawn
      // chunk can differ from the provisional findSpawn() centre used when the
      // cache was warmed, so accept a shifted centre as long as the requested
      // centre chunk itself is cached. The old exact-centre check caused every
      // resumed/new world with a resolved spawn to miss with center-mismatch.
      if (opts.strictCenter && requested && !hasRequested) return fail('center-mismatch', { center, requested });
      this._lastReason = null;
      return {
        ok: true, signature, generator: '263',
        center, radius: clampInt(raw.radius, 0, 8, this.radius),
        chunks, bytes, savedAt: raw.savedAt || 0,
      };
    } catch (e) {
      this._lastReason = 'read-error';
      return fail('read-error', { error: String((e && e.message) || e) });
    }
  }

  // Store chunks in the cache. `chunks` are {cx, cz, g} from the worker/server
  // path. Returns {ok, stored, bytes, reason?}; never throws.
  async store(signature, center, chunks, opts = {}) {
    const blocked = this._blocked();
    if (blocked) { this._lastReason = blocked; return fail(blocked); }
    if (!signature || typeof signature !== 'string' || !validSignature(signature, '263')) return fail('bad-signature');
    const ctr = normalizeCenter(center) || { cx: 0, cz: 0 };
    const radius = clampInt(opts.radius, 0, 8, this.radius);
    const maxChunks = Math.min(this.maxChunks, clampInt(opts.maxChunks, 1, 400, this.maxChunks));
    const maxBytes = Math.min(this.maxBytes, clampInt(opts.maxBytes, 64 * 1024, this.maxBytes, this.maxBytes));
    let list = [];
    for (const item of chunks || []) {
      if (!item) continue;
      const cx = Math.trunc(Number(item.cx));
      const cz = Math.trunc(Number(item.cz));
      if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
      if (Math.max(Math.abs(cx - ctr.cx), Math.abs(cz - ctr.cz)) > radius) continue;
      const g = item.g || item;
      const rec = serializeSpawnChunk(cx, cz, g);
      if (!rec) continue;
      rec._d2 = (cx - ctr.cx) ** 2 + (cz - ctr.cz) ** 2;
      rec._bytes = chunkBytes(rec);
      list.push(rec);
    }
    if (!list.length) return fail('no-chunks');
    // Nearest chunks first; keep as many as fit under both bounds.
    list.sort((a, b) => a._d2 - b._d2 || a.cx - b.cx || a.cz - b.cz);
    const kept = [];
    let bytes = 0;
    for (const rec of list) {
      if (kept.length >= maxChunks) break;
      const b = rec._bytes;
      if (bytes + b > maxBytes) {
        if (kept.length) break;
        return fail('too-large', { bytes: b, maxBytes });
      }
      delete rec._d2;
      delete rec._bytes;
      kept.push(rec);
      bytes += b;
    }
    if (!kept.length) return fail('too-large');
    const record = {
      kind: RECORD_KIND, version: CACHE_VERSION, generator: '263',
      signature, center: ctr, radius, savedAt: this.now(),
      bytes, chunkCount: kept.length, chunks: kept,
    };
    const key = spawnCacheKey(signature);
    try {
      await this.kv.set(key, record);
    } catch (e) {
      this._lastReason = 'write-error';
      return fail('write-error', { error: String((e && e.message) || e) });
    }
    await this.prune(key);
    this._lastReason = null;
    return { ok: true, key, stored: kept.length, bytes, radius };
  }

  // Add cached chunks that the server does not already have. Saved/resumed
  // chunks are in server.chunks before this call and are never replaced.
  async loadIntoServer(signature, server, opts = {}) {
    const loaded = await this.load(signature, opts);
    if (!loaded.ok) return loaded;
    if (!server || typeof server.storeChunk !== 'function') return fail('no-server');
    let map;
    try {
      map = typeof server.chunkMapFor === 'function' ? server.chunkMapFor(0) : server.chunks;
    } catch { map = server.chunks; }
    if (!map || typeof map.has !== 'function') return fail('no-server-chunks');
    let restored = 0, skipped = 0;
    for (const c of loaded.chunks) {
      const k = '0:' + c.cx + ',' + c.cz;
      const s2 = c.g && c.g.s2Chunk;
      // Restored chunks never pass through a worker, so record their
      // structures2 contribution here (also for a saved chunk replacing this
      // cached entry: the cached record describes the same generated chunk).
      if (s2 && typeof server.applyS2ChunkStats === 'function') {
        try { server.applyS2ChunkStats(0, c.cx, c.cz, s2); } catch {}
      }
      if (!s2 && c.g && !c.g.fast) {
        // Old cache record without per-chunk stats: let the worker replace its
        // exact chunks once so the totals are counted instead of dropped.
        c.g.fast = true;
      }
      if (map.has(k)) { skipped++; continue; }
      try {
        server.storeChunk(c.cx, c.cz, 0, c.g);
        restored++;
      } catch { /* a bad chunk must not stop the rest */ }
    }
    return { ok: true, restored, skipped, total: loaded.chunks.length, bytes: loaded.bytes, cachedCenter: loaded.center, radius: loaded.radius };
  }

  // Generate the spawn ring through the server's existing 26.3 worker pool and
  // save the captured generator results. `server` must already have called
  // enableGen263() and startGen263Worker() (a title-time warm LocalServer).
  // It is not made live and must not be serving a player while this runs.
  async prewarm(server, opts = {}) {
    const blocked = this._blocked();
    if (blocked) { this._lastReason = blocked; return fail(blocked); }
    if (!server || typeof server.streamAround !== 'function' || typeof server.storeChunk !== 'function') return fail('no-server');
    const signature = opts.signature || spawnCacheSignature(server.meta || server);
    if (!validSignature(signature, '263')) return fail('bad-signature');
    const radius = clampInt(opts.radius, 0, 8, this.radius);
    let center = normalizeCenter(opts.center);
    if (!center && server.spawn && Number.isFinite(server.spawn.x) && Number.isFinite(server.spawn.z)) {
      center = { cx: Math.floor(server.spawn.x / 16), cz: Math.floor(server.spawn.z / 16) };
    }
    if (!center) center = { cx: 0, cz: 0 };
    const needed = (2 * radius + 1) ** 2;
    const inRing = (cx, cz) => Math.max(Math.abs(cx - center.cx), Math.abs(cz - center.cz)) <= radius;
    // Accept an existing record for the same world signature even if its
    // stored centre differs (findSpawn() before resolveSpawn()). Skip work only
    // when every chunk of the requested ring is already cached.
    const existing = await this.load(signature, {});
    if (existing.ok) {
      const have = new Set(existing.chunks.map((c) => c.cx + ',' + c.cz));
      // Reuse a full record for the same world when the requested centre chunk
      // is inside it, even if the stored record centre is the older
      // findSpawn() chunk. The cache match only needs the centre chunk; any
      // outer ring outside the old record is filled by the live stream.
      if (have.has(center.cx + ',' + center.cz) &&
          (existing.radius >= radius || existing.chunks.length >= needed)) {
        return { ok: true, cached: true, stored: existing.chunks.length, bytes: existing.bytes, center, radius };
      }
    }
    let workers = 0;
    try { workers = (server.genWorkers || []).filter(Boolean).length; } catch { workers = 0; }
    if (!workers) return fail('no-workers');

    const captured = new Map();
    // Keep previously cached chunks in the requested ring while filling the
    // missing ones, so a partial/older record is upgraded instead of downgraded.
    if (existing.ok) {
      for (const c of existing.chunks) {
        if (inRing(c.cx, c.cz)) captured.set(c.cx + ',' + c.cz, c.g);
      }
    }
    const origStore = server.storeChunk;
    let timedOut = false, error = null, timer = null;
    server.storeChunk = function wrappedStore(cx, cz, dim, g, ...rest) {
      try {
        if ((dim | 0) === 0 && inRing(cx, cz)) {
          captured.set(cx + ',' + cz, g);
          if (typeof opts.onProgress === 'function') {
            try { opts.onProgress({ done: captured.size, total: needed }); } catch {}
          }
        }
      } catch {}
      return origStore.call(this, cx, cz, dim, g, ...rest);
    };
    try {
      const timeoutMs = clampInt(opts.timeoutMs, 1000, 300000, 90000);
      await new Promise((resolve) => {
        let settled = false;
        const finish = () => { if (settled) return; settled = true; resolve(); };
        timer = setTimeout(() => { timedOut = true; finish(); }, timeoutMs);
        Promise.resolve()
          .then(() => server.streamAround(center.cx, center.cz, radius, opts.fast !== false))
          .then(finish, (e) => { error = String((e && e.message) || e); finish(); });
      });
    } finally {
      if (timer) clearTimeout(timer);
      server.storeChunk = origStore;
    }
    const chunks = [];
    for (const [k, g] of captured) {
      const [cx, cz] = k.split(',').map(Number);
      chunks.push({ cx, cz, g });
    }
    if (!chunks.length) return fail(error ? 'generate-error' : 'no-chunks', { error, timedOut: timedOut || undefined });
    const stored = await this.store(signature, center, chunks, { radius });
    if (!stored.ok) return { ...stored, error, timedOut: timedOut || undefined };
    return { ...stored, cached: false, generated: chunks.length, timedOut: timedOut || undefined, error };
  }

  // Drop old cache entries, keeping the newest few. World saves use other keys
  // and are never touched because only this prefix is considered.
  async prune(keepKey) {
    if (!this.kv || typeof this.kv.keys !== 'function') return;
    try {
      const keys = await this.kv.keys();
      const mine = (keys || []).map(String).filter((k) => k.startsWith(this.prefix) && k !== keepKey);
      if (!mine.length) return;
      const rows = [];
      for (const k of mine) {
        let savedAt = 0;
        try { const v = await this.kv.get(k); savedAt = (v && Number(v.savedAt)) || 0; } catch {}
        rows.push({ k, savedAt });
      }
      rows.sort((a, b) => b.savedAt - a.savedAt);
      const keep = Math.max(0, this.maxEntries - 1);
      for (const row of rows.slice(keep)) {
        try { if (typeof this.kv.delete === 'function') await this.kv.delete(row.k); } catch {}
      }
    } catch { /* pruning is optional */ }
  }

  async clear(signature) {
    const blocked = this._blocked();
    if (blocked) return fail(blocked);
    try {
      if (typeof this.kv.delete !== 'function') return fail('no-delete');
      await this.kv.delete(spawnCacheKey(signature));
      return { ok: true };
    } catch (e) { return fail('delete-error', { error: String((e && e.message) || e) }); }
  }
}

export function createSpawnCache(opts = {}) {
  return new SpawnCache(opts);
}

// Pick the entry to warm during the title: the newest world, or the fixed
// default seed when there are no worlds. The caller should verify that the
// chosen save will really use the 26.3 generator before calling prewarm.
export function pickWarmEntry(list) {
  const worlds = Array.isArray(list) ? list.slice() : [];
  worlds.sort((a, b) => ((b && b.updated) || 0) - ((a && a.updated) || 0));
  const w = worlds[0];
  if (w && typeof w === 'object') return { entry: w, isDefault: false, meta: { ...DEFAULT_WARM_META, ...w, generator: '263' } };
  return { entry: null, isDefault: true, meta: { ...DEFAULT_WARM_META } };
}

export default { SpawnCache, createSpawnCache, spawnCacheSignature, spawnCacheKey, serializeSpawnChunk, pickWarmEntry, defaultLowMemoryCheck, DEFAULT_WARM_META, SPAWN_CACHE_PREFIX };
