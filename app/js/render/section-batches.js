// Terrain draw batching cache (client half of `mc_render::section_batch`).
//
// At render distance 8 the renderer submits hundreds of terrain draws per
// frame: one per visible section and layer, each with its own model matrix
// upload and VAO bind. `mc_render::section_batch` (wasm: `k_section_batch_build`)
// merges up to 3x3x3 adjacent sections of one order-independent layer into one
// buffer, re-encoding the unorm16 positions against the bucket origin on a
// coarser power-of-two grid and reporting the `pos_scale` the shader must use.
//
// This module is the client half and stays pure data (no GL, no DOM): bucket
// membership and versions, the input blob the wasm batcher reads, the output
// blob it returns, and the per-frame choice between batch draws and per-section
// draws. `renderer.js` owns the GPU meshes; `mesh-service.js` owns the worker.
//
// Adapted from the friend repository's client/js/render/section-batches.js
// (GPL-3.0; 26.3 layer set: solid + cutout, cutout wire id 2).
// Rules:
// - solid and cutout may merge (order independent); translucent never does
//   (it blends in submission order).
// - batches never mix layers or LOD tiers.
// - a member rebuild invalidates only its bucket.
// - anything missing/stale falls back to the existing per-section path.
//
// Run-time opt-out: `?batch=off`, `?batch=0`, or globalThis.MC_SECTION_BATCH=false.

export const BATCH_LAYER_NAMES = ['solid', 'cutout'];
export const BATCH_LAYER_IDS = { solid: 0, cutoutMipped: 1, cutout: 2, translucent: 3, tripwire: 4 };
export const BATCH_AXIS = 3; // 3x3x3 sections = 48 blocks; 1/1024 block grid
export const BATCH_MAX_VERTICES = 262144; // u32 indices: a latency cap, not a format limit
const BYTES_PER_VERTEX = 20;
const CHURN_WINDOW_MS = 750;
const CHURN_LIMIT = 12;
export const CHURN_MAX_VERTICES = 65536;
const SETTLE_MS = 300;
const RETRY_MS = 900;
const PENDING_TIMEOUT_MS = 8000;
const MAX_PENDING = 2;
export const DEFAULT_BATCH_CAP_BYTES = 32 * 1024 * 1024;

/** Runtime opt-out: `?batch=off`, `?batch=0`, or `globalThis.MC_SECTION_BATCH=false`. */
export function batchingRequested(scope = globalThis) {
  if (scope && scope.MC_SECTION_BATCH === false) return false;
  if (scope && scope.MC_SECTION_BATCH === true) return true;
  try {
    const q = new URLSearchParams(scope?.location?.search || '').get('batch');
    if (q === 'off' || q === '0' || q === 'false') return false;
  } catch (e) { /* no location (node tests) */ }
  return true;
}

/** Bucket a section belongs to, in section coordinates. */
export function bucketCoords(cx, sy, cz, axis = BATCH_AXIS) {
  return [Math.floor(cx / axis), Math.floor(sy / axis), Math.floor(cz / axis)];
}

export function bucketKeyFor(layerName, lod, cx, sy, cz, axis = BATCH_AXIS) {
  const [bx, by, bz] = bucketCoords(cx, sy, cz, axis);
  return `${layerName}|${lod ? 1 : 0}|${bx},${by},${bz}`;
}

/** World-space minimum corner of a bucket. */
export function bucketOrigin(cx, sy, cz, axis = BATCH_AXIS) {
  const [bx, by, bz] = bucketCoords(cx, sy, cz, axis);
  return [bx * axis * 16, by * axis * 16, bz * axis * 16];
}

/** Quad-list indices (four vertices per quad), matching `device.quadIndices`. */
export function quadIndices(quads) {
  const out = new Uint32Array(quads * 6);
  for (let i = 0; i < quads; i++) {
    const v = i * 4, o = i * 6;
    out[o] = v; out[o + 1] = v + 1; out[o + 2] = v + 2;
    out[o + 3] = v; out[o + 4] = v + 2; out[o + 5] = v + 3;
  }
  return out;
}

/**
 * Build the `k_section_batch_build` input blob.
 * meshes: [{ origin:[x,y,z], layer:0..4, lod:boolean, vertices:Uint8Array, indices:Uint32Array }]
 */
export function encodeBatchInput(meshes, axis = BATCH_AXIS, maxVertices = BATCH_MAX_VERTICES) {
  let size = 12;
  for (const m of meshes) size += 28 + m.vertices.byteLength + m.indices.length * 4;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, meshes.length, true);
  dv.setUint32(4, axis >>> 0, true);
  dv.setUint32(8, maxVertices >>> 0, true);
  let o = 12;
  for (const m of meshes) {
    dv.setInt32(o, m.origin[0] | 0, true);
    dv.setInt32(o + 4, m.origin[1] | 0, true);
    dv.setInt32(o + 8, m.origin[2] | 0, true);
    dv.setUint32(o + 12, m.layer >>> 0, true);
    dv.setUint32(o + 16, m.lod ? 1 : 0, true);
    dv.setUint32(o + 20, (m.vertices.byteLength / BYTES_PER_VERTEX) >>> 0, true);
    dv.setUint32(o + 24, m.indices.length >>> 0, true);
    o += 28;
    out.set(m.vertices, o); o += m.vertices.byteLength;
    for (let i = 0; i < m.indices.length; i++) { dv.setUint32(o, m.indices[i] >>> 0, true); o += 4; }
  }
  return out;
}

/** Parse the `k_section_batch_build` output blob. Throws on truncated input. */
export function parseBatchOutput(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const read = (n) => { if (o + n > bytes.byteLength) throw new Error('truncated batch blob'); };
  read(4);
  const count = dv.getUint32(o, true); o += 4;
  const out = [];
  for (let i = 0; i < count; i++) {
    read(36);
    const layer = dv.getUint32(o, true);
    const flags = dv.getUint32(o + 4, true);
    const ox = dv.getInt32(o + 8, true), oy = dv.getInt32(o + 12, true), oz = dv.getInt32(o + 16, true);
    const posScale = dv.getFloat32(o + 20, true);
    const sectionCount = dv.getUint32(o + 24, true);
    const vertexCount = dv.getUint32(o + 28, true);
    const indexCount = dv.getUint32(o + 32, true);
    o += 36;
    const vBytes = vertexCount * BYTES_PER_VERTEX;
    read(vBytes + indexCount * 4);
    const vertices = bytes.subarray(o, o + vBytes); o += vBytes;
    const indices = new Uint32Array(indexCount);
    for (let k = 0; k < indexCount; k++) { indices[k] = dv.getUint32(o, true); o += 4; }
    out.push({ layer, lod: !!(flags & 1), origin: [ox, oy, oz], posScale, sectionCount, vertices, indices });
  }
  return out;
}

// The terrain vertex shader decodes a packed position as `q/2048 - 8` (aPos is
// the unorm16 value, so `aPos * (65535/2048) - 8`). A batch stores
// `q = (world - origin + 8) * posScale` instead, so one model matrix can place
// every batch without a shader change: with `s = 2048 / posScale`,
//   world = s * (q/2048 - 8) + origin + 8s - 8
//   (world - origin + 8) * posScale * s/2048 - 8s + origin + 8s - 8 = world
// The scale is a power of two (posScale 1024/2048 from the batcher), so the
// transform is exact in float32 and the per-section path is unaffected.
export const TERRAIN_POS_SCALE = 2048;

/**
 * Model matrix for drawing one batch. Pass the `posScale` and `origin` the
 * batcher reported for that batch, not the bucket's.
 */
export function batchModelMatrix(posScale, origin, out = new Float32Array(16)) {
  const s = TERRAIN_POS_SCALE / (posScale || TERRAIN_POS_SCALE);
  out.fill(0);
  out[0] = s; out[5] = s; out[10] = s; out[15] = 1;
  out[12] = origin[0] + 8 * s - 8;
  out[13] = origin[1] + 8 * s - 8;
  out[14] = origin[2] + 8 * s - 8;
  return out;
}

/**
 * Buckets, members and versions for one device. `onDispose(mesh)` releases a
 * batch's GPU mesh when it is invalidated.
 */
export class BatchCache {
  constructor({ axis = BATCH_AXIS, maxVertices = BATCH_MAX_VERTICES, capBytes = DEFAULT_BATCH_CAP_BYTES, onDispose = null, now = () => 0 } = {}) {
    this.axis = axis;
    this.maxVertices = maxVertices;
    this.capBytes = Math.max(0, capBytes); // 0 disables the ceiling
    this.onDispose = onDispose;
    this.now = now;
    this.sections = new Map(); // sectionKey -> snapshot
    this.buckets = new Map(); // bucketKey -> bucket
    this.requests = new Map(); // request id -> { bucketKey, revision }
    this.uploads = new Map(); // request id -> bucketKey (output arrived, meshes not yet)
    this.enabled = true;
    this.nextId = 1;
    this.rebuilds = 0;
    this.bytes = 0; // GPU bytes in ready batches
    this.cappedBytes = 0;
    this.evicted = 0;
    this.failures = 0;
    this._updates = [];
    this._updateHead = 0;
    this._visible = new Set();
    this._visibleDirty = new Set();
    this._pending = new Set();
    this._frameNow = 0;
    this._pickBatches = [];
    this._pickSections = [];
    this._pickSeen = new Set();
  }

  /** Register or refresh a section mesh. layers: { solid: Uint8Array, ... } */
  setSection(key, { cx, sy, cz, lod = false, version = 0, layers = null, origin = null }) {
    if (!this.enabled) return null;
    const prev = this.sections.get(key);
    if (prev) this._detach(prev);
    const snap = { key, cx, sy, cz, lod: !!lod, version, origin: origin || [cx * 16, sy * 16, cz * 16], layers: {}, idx: {}, buckets: {} };
    if (layers) {
      for (const name of BATCH_LAYER_NAMES) {
        const bytes = layers[name];
        if (bytes && bytes.length) snap.layers[name] = bytes;
      }
    }
    this.sections.set(key, snap);
    const at = this.now();
    this._attach(snap, at);
    this._updates.push(at);
    return snap;
  }

  removeSection(key) {
    const snap = this.sections.get(key);
    if (!snap) return;
    this._detach(snap);
    this.sections.delete(key);
  }

  clear() {
    for (const bucket of this.buckets.values()) this._dropMeshes(bucket);
    this.buckets.clear();
    this.sections.clear();
    this.requests.clear();
    this.uploads.clear();
    this._visible.clear();
    this._visibleDirty.clear();
    this._pending.clear();
    this._updates.length = 0;
    this._updateHead = 0;
    this.rebuilds = 0;
    this.bytes = 0;
    this.cappedBytes = 0;
    this.evicted = 0;
    this.failures = 0;
  }

  disable() {
    this.enabled = false;
    this._pending.clear();
    this._visibleDirty.clear();
    this._visible.clear();
    for (const bucket of this.buckets.values()) { this._dropMeshes(bucket); bucket.status = 'dirty'; }
    this.buckets.clear();
    this.requests.clear();
    this.uploads.clear();
    // Release the retained source bytes too: without batching they are dead weight.
    this.sections.clear();
    this.bytes = 0;
    this.cappedBytes = 0;
    this.evicted = 0;
  }

  beginFrame(now = this.now()) {
    this._frameNow = now;
    this._visible.clear();
    this._visibleDirty.clear();
  }

  markVisible(vis) {
    for (let i = 0; i < vis.length; i++) this.markSectionVisible(vis[i].key);
  }

  markSectionVisible(key) {
    const snap = this.sections.get(key);
    if (!snap) return;
    for (const name in snap.buckets) {
      const bucketKey = snap.buckets[name];
      const bucket = this.buckets.get(bucketKey);
      if (!bucket) continue;
      this._visible.add(bucketKey);
      bucket.lastSeen = this._frameNow;
      if (bucket.status === 'dirty' && bucket.members.size >= 2) this._visibleDirty.add(bucketKey);
    }
  }

  /** True while section uploads arrive faster than CHURN_LIMIT per window. */
  churning(now = this.now()) {
    const cutoff = now - CHURN_WINDOW_MS;
    let head = this._updateHead;
    while (head < this._updates.length && this._updates[head] < cutoff) head++;
    if (head > 256) { this._updates.splice(0, head); head = 0; }
    this._updateHead = head;
    return this._updates.length - head > CHURN_LIMIT;
  }

  /** Dirty, visible buckets worth (re)building, as `{ id, bucketKey, blob }`. */
  requestBuilds(now = this.now(), limit = 2) {
    if (!this.enabled) return [];
    this._evict(now);
    if (this.capBytes > 0 && this.bytes >= this.capBytes) { this.cappedBytes = this.bytes; return []; }
    for (const bucket of this._pending) {
      if (now - (bucket.lastAttempt || 0) <= PENDING_TIMEOUT_MS) continue;
      this.requests.delete(bucket.pendingId);
      this.uploads.delete(bucket.pendingId);
      bucket.pendingId = 0;
      this._failBucket(bucket);
    }
    if (this._pending.size >= MAX_PENDING) return [];
    const churning = this._lastChurn = this.churning(now);
    const budget = churning ? 1 : Math.max(1, limit);
    const maxVertices = churning ? Math.min(this.maxVertices, CHURN_MAX_VERTICES) : this.maxVertices;
    const out = [];
    for (const bucketKey of this._visibleDirty) {
      if (out.length >= budget || this._pending.size >= MAX_PENDING) break;
      const bucket = this.buckets.get(bucketKey);
      if (!bucket) { this._visibleDirty.delete(bucketKey); continue; }
      if (bucket.status !== 'dirty' || bucket.members.size < 2) continue;
      if (churning && now - (bucket.lastMemberAt || 0) < SETTLE_MS) continue;
      if (now - (bucket.lastAttempt || 0) < RETRY_MS) continue;
      const blob = this._encode(bucket, maxVertices);
      if (!blob) continue;
      const id = this.nextId++;
      bucket.status = 'pending';
      bucket.pendingId = id;
      bucket.lastAttempt = now;
      bucket.lastRevision = bucket.revision;
      this.requests.set(id, { bucketKey: bucket.key, revision: bucket.revision });
      this._pending.add(bucket);
      out.push({ id, bucketKey: bucket.key, blob });
    }
    return out;
  }

  _evict(now = this._frameNow) {
    if (this.capBytes <= 0 || this.bytes <= this.capBytes) return;
    this.cappedBytes = Math.max(this.cappedBytes, this.bytes);
    const target = this.capBytes * 0.9;
    const candidates = [];
    for (const bucket of this.buckets.values()) {
      if (bucket.status !== 'ready' || !bucket.meshes?.length) continue;
      if (this._visible.has(bucket.key)) continue;
      candidates.push(bucket);
    }
    candidates.sort((a, b) => (a.lastSeen || 0) - (b.lastSeen || 0));
    for (const bucket of candidates) {
      if (this.bytes <= target) break;
      this._dropMeshes(bucket);
      bucket.status = 'dirty';
      this.evicted++;
    }
  }

  /** Output blob arrived. Returns the parsed batches (to upload) or null. */
  accept(id, bytes) {
    const req = this.requests.get(id);
    if (!req) return null;
    this.requests.delete(id);
    const bucket = this.buckets.get(req.bucketKey);
    if (!bucket || bucket.pendingId !== id || bucket.revision !== req.revision) return null;
    let parsed;
    try { parsed = parseBatchOutput(bytes); } catch (e) { this._failBucket(bucket); return null; }
    if (!parsed.length) { this._failBucket(bucket); return null; }
    const layerId = BATCH_LAYER_IDS[bucket.layerName];
    for (const batch of parsed) {
      if (batch.layer !== layerId || batch.lod !== bucket.lod) {
        this._failBucket(bucket);
        return null;
      }
    }
    bucket.status = 'uploading';
    this.uploads.set(id, bucket.key);
    return parsed;
  }

  /** GPU meshes for an accepted blob: [{ mesh, model, posScale, lod }]. */
  setMeshes(id, meshes) {
    const key = this.uploads.get(id);
    this.uploads.delete(id);
    const bucket = key && this.buckets.get(key);
    if (!bucket) { for (const m of meshes || []) this.onDispose?.(m.mesh); return false; }
    if (bucket.pendingId !== id || bucket.status !== 'uploading') {
      for (const m of meshes || []) this.onDispose?.(m.mesh);
      return false;
    }
    bucket.meshes = meshes || [];
    bucket.bytes = 0;
    for (const m of bucket.meshes) bucket.bytes += (m.byteLength || m.mesh?.byteLength || 0) + (m.mesh?.indexCount || 0) * 4;
    this.bytes += bucket.bytes;
    if (this.capBytes > 0 && this.bytes > this.capBytes) this.cappedBytes = Math.max(this.cappedBytes, this.bytes);
    bucket.status = bucket.meshes.length ? 'ready' : 'dirty';
    bucket.pendingId = 0;
    bucket.lastSeen = this._frameNow;
    this._pending.delete(bucket);
    if (bucket.status === 'ready') this.rebuilds++;
    return bucket.status === 'ready';
  }

  fail(id, { unsupported = false } = {}) {
    if (unsupported) { this.disable(); return; }
    const req = this.requests.get(id);
    this.requests.delete(id);
    this.uploads.delete(id);
    const bucket = req && this.buckets.get(req.bucketKey);
    if (bucket && bucket.pendingId === id) this._failBucket(bucket);
  }

  /** Batches covering the visible sections and the sections left per-draw. */
  pick(layerName, vis) {
    if (!this.enabled || !BATCH_LAYER_NAMES.includes(layerName)) return null;
    const batches = this._pickBatches, sections = this._pickSections, seen = this._pickSeen;
    batches.length = 0; sections.length = 0; seen.clear();
    for (let i = 0; i < vis.length; i++) {
      const s = vis[i];
      const snap = this.sections.get(s.key);
      const bucket = snap && this.buckets.get(snap.buckets[layerName]);
      if (bucket && bucket.status === 'ready' && bucket.meshes.length) {
        if (!seen.has(bucket.key)) { seen.add(bucket.key); for (const m of bucket.meshes) batches.push(m); }
      } else sections.push(s);
    }
    return { batches, sections };
  }

  stats() {
    let ready = 0, pending = 0;
    for (const bucket of this.buckets.values()) {
      if (bucket.status === 'ready' || bucket.status === 'uploading') ready++;
      else if (bucket.status === 'pending') pending++;
    }
    return {
      enabled: this.enabled, buckets: this.buckets.size, ready, pending,
      rebuilds: this.rebuilds, bytes: this.bytes, failures: this.failures,
      evicted: this.evicted, cappedBytes: this.cappedBytes, capBytes: this.capBytes,
      churning: !!this._lastChurn, visibleDirty: this._visibleDirty.size,
    };
  }

  // ---------------------------------------------------------------- internals

  _attach(snap, at = this.now()) {
    for (const name in snap.layers) {
      const key = bucketKeyFor(name, snap.lod, snap.cx, snap.sy, snap.cz, this.axis);
      snap.buckets[name] = key;
      let bucket = this.buckets.get(key);
      if (!bucket) {
        bucket = {
          key, layerName: name, layerId: BATCH_LAYER_IDS[name], lod: snap.lod,
          origin: bucketOrigin(snap.cx, snap.sy, snap.cz, this.axis),
          members: new Map(), status: 'dirty', revision: 0, pendingId: 0,
          lastAttempt: 0, lastRevision: -1, meshes: null, bytes: 0,
          lastSeen: 0, lastMemberAt: at,
        };
        this.buckets.set(key, bucket);
      }
      bucket.members.set(snap.key, snap.version);
      bucket.lastMemberAt = at;
      this._invalidate(bucket);
    }
  }

  _detach(snap) {
    for (const name in snap.buckets) {
      const key = snap.buckets[name];
      const bucket = this.buckets.get(key);
      if (!bucket) continue;
      bucket.members.delete(snap.key);
      this._invalidate(bucket);
      if (!bucket.members.size) {
        this._dropMeshes(bucket);
        this.buckets.delete(key);
        this._visible.delete(key);
        this._visibleDirty.delete(key);
        this._pending.delete(bucket);
      }
    }
  }

  _invalidate(bucket) {
    if (bucket.meshes) this._dropMeshes(bucket);
    bucket.status = 'dirty';
    bucket.revision++;
    bucket.pendingId = 0;
    bucket.lastAttempt = 0; // a changed member rebuilds now; failures keep their retry time
    this._pending.delete(bucket);
  }

  _dropMeshes(bucket) {
    if (bucket.meshes) for (const m of bucket.meshes) if (m?.mesh) this.onDispose?.(m.mesh);
    bucket.meshes = null;
    this.bytes = Math.max(0, this.bytes - (bucket.bytes || 0));
    bucket.bytes = 0;
  }

  _failBucket(bucket) {
    this._dropMeshes(bucket);
    const pending = bucket.pendingId;
    bucket.status = 'dirty';
    bucket.pendingId = 0;
    this._pending.delete(bucket);
    this.failures++;
    bucket.failures = (bucket.failures || 0) + 1;
    if (pending) this.uploads.delete(pending);
  }

  _encode(bucket, maxVertices = this.maxVertices) {
    const meshes = [];
    for (const key of bucket.members.keys()) {
      const snap = this.sections.get(key);
      if (!snap || !snap.layers[bucket.layerName]) continue;
      if (snap.lod !== bucket.lod) continue;
      const vertices = snap.layers[bucket.layerName];
      const indices = snap.idx[bucket.layerName] || (snap.idx[bucket.layerName] = quadIndices(vertices.length / (BYTES_PER_VERTEX * 4)));
      meshes.push({
        origin: snap.origin,
        layer: bucket.layerId,
        lod: bucket.lod,
        vertices,
        indices,
      });
    }
    if (meshes.length < 2) return null;
    try { return encodeBatchInput(meshes, this.axis, maxVertices); } catch (e) { return null; }
  }
}
