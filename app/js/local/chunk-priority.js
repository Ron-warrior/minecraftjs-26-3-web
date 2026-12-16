// Nearest-first chunk ordering for the local server's chunk streaming and
// spawn pre-generation. Pure helpers (plus one small queue) with no world,
// generator or DOM state: callers pass chunk coordinates, the player's world
// position and the radius, and get deterministic chunk requests back.
//
// Ordering is Euclidean distance from the player to the chunk centre, nearest
// first. Ties compare the Chebyshev ring (smaller first), then chunk delta x,
// then delta z, then absolute chunk x/z. That keeps the old ring order for
// equal-distance chunks without depending on Map/Set insertion order.

export const CHUNK_SIZE = 16;

export function chunkKey(cx, cz) { return cx + ',' + cz; }

export function chunkCenter(cx, cz) {
  return [cx * CHUNK_SIZE + CHUNK_SIZE / 2, cz * CHUNK_SIZE + CHUNK_SIZE / 2];
}

// Squared distance from the player's world X/Z to a chunk centre. Squared
// distance is enough for ordering and avoids a sqrt per candidate.
export function chunkDistanceSq(cx, cz, playerX, playerZ) {
  const c = chunkCenter(cx, cz);
  const dx = c[0] - playerX, dz = c[1] - playerZ;
  return dx * dx + dz * dz;
}

// Deterministic comparator for descriptors made by orderedChunks/queue.
export function compareChunkDistance(a, b) {
  return (a.dist2 - b.dist2)
    || (a.ring - b.ring)
    || (a.dx - b.dx)
    || (a.dz - b.dz)
    || (a.cx - b.cx)
    || (a.cz - b.cz);
}

function makeDescriptor(cx, cz, centerCx, centerCz, playerX, playerZ, exactRadius) {
  const dx = cx - centerCx, dz = cz - centerCz;
  const ring = Math.max(Math.abs(dx), Math.abs(dz));
  const d = {
    cx, cz, dx, dz, ring,
    dist2: chunkDistanceSq(cx, cz, playerX, playerZ),
  };
  if (exactRadius !== undefined) d.exact = ring <= exactRadius;
  return d;
}

// Return chunks in a Chebyshev square around (centerCx, centerCz), nearest to
// the player first. Options:
//   playerX, playerZ  world position used for distance (defaults to the
//                     centre of the origin chunk)
//   minRing           skip rings smaller than this (default 0)
//   maxChunks         cap the returned list (default unlimited)
//   exactRadius       optional tag: d.exact = ring <= exactRadius
//   filter            optional (d) => boolean, applied before sorting/capping
export function orderedChunks(centerCx, centerCz, radius, opts = {}) {
  const ccx = centerCx | 0, ccz = centerCz | 0;
  const R0 = Math.floor(Number(radius) || 0);
  if (R0 < 0) return [];
  const R = R0;
  const minRing = Math.max(0, Math.floor(Number(opts.minRing) || 0));
  const maxChunks = opts.maxChunks === undefined ? Infinity
    : Math.max(0, Math.floor(Number(opts.maxChunks) || 0));
  const playerX = Number.isFinite(opts.playerX) ? opts.playerX : ccx * CHUNK_SIZE + CHUNK_SIZE / 2;
  const playerZ = Number.isFinite(opts.playerZ) ? opts.playerZ : ccz * CHUNK_SIZE + CHUNK_SIZE / 2;
  const exactRadius = opts.exactRadius === undefined ? undefined : Number(opts.exactRadius);
  const filter = typeof opts.filter === 'function' ? opts.filter : null;
  const out = [];
  if (maxChunks <= 0 || minRing > R) return out;
  for (let dx = -R; dx <= R; dx++) {
    for (let dz = -R; dz <= R; dz++) {
      const ring = Math.max(Math.abs(dx), Math.abs(dz));
      if (ring < minRing) continue;
      const d = makeDescriptor(ccx + dx, ccz + dz, ccx, ccz, playerX, playerZ, exactRadius);
      if (filter && !filter(d)) continue;
      out.push(d);
    }
  }
  out.sort(compareChunkDistance);
  if (out.length > maxChunks) out.length = maxChunks;
  return out;
}

// Bounded spawn pre-generation plan. Always starts at the centre chunk (the
// chunk centre is closer to a point inside that chunk than any neighbour's
// centre), then walks nearest-first up to maxChunks. The radius is clamped to
// maxRadius (default 4, i.e. 9x9 chunks) and maxChunks defaults to the whole
// clamped square. Callers that need a hard memory cap should set maxChunks
// (for example 25 for a 5x5 spawn area).
export function spawnPregenOrder(centerCx, centerCz, opts = {}) {
  const ccx = centerCx | 0, ccz = centerCz | 0;
  const maxRadius = opts.maxRadius === undefined ? 4
    : Math.max(0, Math.floor(Number(opts.maxRadius) || 0));
  const radius = Math.max(0, Math.min(maxRadius, Math.floor(Number(opts.radius ?? 2) || 0)));
  const full = (2 * radius + 1) * (2 * radius + 1);
  const want = opts.maxChunks === undefined ? full : Math.floor(Number(opts.maxChunks) || 0);
  const maxChunks = Math.max(0, Math.min(full, want));
  return orderedChunks(ccx, ccz, radius, { ...opts, maxChunks });
}

// Small binary min-heap of chunk descriptors for callers that add chunks
// incrementally. Ties use the same deterministic comparator as orderedChunks.
export class ChunkPriorityQueue {
  constructor(playerX = 0, playerZ = 0) {
    this.playerX = Number(playerX) || 0;
    this.playerZ = Number(playerZ) || 0;
    this.items = [];
    this._center = null;
  }

  get size() { return this.items.length; }
  get isEmpty() { return this.items.length === 0; }

  // Recompute priorities after the player moves, then restore heap order.
  rebase(playerX, playerZ, centerCx = null, centerCz = null) {
    this.playerX = Number(playerX) || 0;
    this.playerZ = Number(playerZ) || 0;
    this._center = centerCx === null || centerCz === null ? null : [centerCx | 0, centerCz | 0];
    for (const it of this.items) {
      if (this._center) {
        it.dx = it.cx - this._center[0];
        it.dz = it.cz - this._center[1];
        it.ring = Math.max(Math.abs(it.dx), Math.abs(it.dz));
      }
      it.dist2 = chunkDistanceSq(it.cx, it.cz, this.playerX, this.playerZ);
    }
    for (let i = (this.items.length >> 1) - 1; i >= 0; i--) this._down(i);
  }

  push(cx, cz, meta = null, centerCx = null, centerCz = null) {
    cx |= 0; cz |= 0;
    const ref = centerCx === null || centerCz === null ? this._center : [centerCx | 0, centerCz | 0];
    const dx = ref ? cx - ref[0] : 0, dz = ref ? cz - ref[1] : 0;
    const item = {
      cx, cz, dx, dz, ring: ref ? Math.max(Math.abs(dx), Math.abs(dz)) : 0,
      dist2: chunkDistanceSq(cx, cz, this.playerX, this.playerZ),
      meta,
    };
    this.items.push(item);
    this._up(this.items.length - 1);
    return item;
  }

  peek() { return this.items.length ? this.items[0] : null; }

  pop() {
    const a = this.items;
    if (!a.length) return null;
    const top = a[0];
    const last = a.pop();
    if (a.length) { a[0] = last; this._down(0); }
    return top;
  }

  clear() { this.items.length = 0; }

  _less(i, j) {
    const c = compareChunkDistance(this.items[i], this.items[j]);
    return c < 0;
  }

  _up(i) {
    const a = this.items;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this._less(i, p)) break;
      const t = a[i]; a[i] = a[p]; a[p] = t;
      i = p;
    }
  }

  _down(i) {
    const a = this.items, n = a.length;
    for (;;) {
      const l = i * 2 + 1, r = l + 1;
      let m = i;
      if (l < n && this._less(l, m)) m = l;
      if (r < n && this._less(r, m)) m = r;
      if (m === i) break;
      const t = a[i]; a[i] = a[m]; a[m] = t;
      i = m;
    }
  }
}
