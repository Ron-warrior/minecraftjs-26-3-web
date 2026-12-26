// MeshPool.init must never hang boot forever when a worker fails, stalls, or
// the worker script cannot load. Failed workers are dropped; if none survive,
// the in-thread LocalMeshWorker takes over.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MeshPool, LocalMeshWorker } from '../app/js/render/mesh-service.js';
import { setPlatform } from '../app/js/platform/platform.js';

const rd = (p) => JSON.parse(fs.readFileSync(new URL('../app/data/' + p, import.meta.url), 'utf8'));
const initMsg = {
  type: 'init',
  blocksJson: rd('blocks.json'),
  shapesJson: rd('blockCollisionShapes.json'),
  biomesJson: rd('biomes.json'),
  models: {},
  blockstates: {},
  atlas: {},
  mc263: {},
};

class FakeWorker {
  constructor(name, mode = 'ready') {
    this.name = name;
    this.mode = mode;
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
    this.terminated = false;
    this.received = [];
  }
  postMessage(msg) {
    this.received.push(msg);
    if (this.mode === 'throw') throw new Error(this.name + ' post failed');
    if (this.mode === 'ready') queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }));
    if (this.mode === 'error') queueMicrotask(() => this.onerror?.({ message: this.name + ' failed' }));
  }
  terminate() { this.terminated = true; }
}

function useWorkers(workers) {
  const queue = [...workers];
  setPlatform({ createWorker: () => queue.shift() || null });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. All workers ready: resolves, handlers restored.
{
  const a = new FakeWorker('a'), b = new FakeWorker('b');
  useWorkers([a, b]);
  const pool = new MeshPool('u', 2);
  assert.equal(pool.size, 2);
  await pool.init(initMsg, { timeoutMs: 100 });
  assert.equal(pool.size, 2);
  assert.deepEqual(pool.workers, [a, b]);
  assert.equal(a.received.length, 1);
  assert.equal(b.received.length, 1);
  assert.equal(a.onerror, null);
  assert.equal(a.onmessageerror, null);
}

// 2. One stalled worker: removed + terminated on timeout, survivor keeps boot alive.
{
  const a = new FakeWorker('a', 'ready'), b = new FakeWorker('b', 'stall');
  useWorkers([a, b]);
  const pool = new MeshPool('u', 2);
  const t0 = Date.now();
  await pool.init(initMsg, { timeoutMs: 40 });
  assert.ok(Date.now() - t0 >= 30, 'waited for the worker timeout');
  assert.equal(pool.size, 1);
  assert.deepEqual(pool.workers, [a]);
  assert.equal(b.terminated, true);
}

// 3. One worker errors: removed immediately, survivor ready -> resolves.
{
  const a = new FakeWorker('a', 'error'), b = new FakeWorker('b', 'ready');
  useWorkers([a, b]);
  const pool = new MeshPool('u', 2);
  await pool.init(initMsg, { timeoutMs: 500 });
  assert.equal(pool.size, 1);
  assert.deepEqual(pool.workers, [b]);
  assert.equal(a.terminated, true);
}

// 4. All workers fail: one in-thread LocalMeshWorker takes over and answers ready.
{
  const a = new FakeWorker('a', 'error'), b = new FakeWorker('b', 'throw');
  useWorkers([a, b]);
  const pool = new MeshPool('u', 2);
  await pool.init(initMsg, { timeoutMs: 500 });
  assert.equal(pool.size, 1);
  assert.equal(pool.workers.length, 1);
  assert.equal(pool.workers[0].constructor, LocalMeshWorker);
  assert.equal(a.terminated, true);
  assert.equal(b.terminated, true);
  assert.equal(pool.workers[0].onerror, null);
}

// 5. All workers stall: timeout removes all, LocalMeshWorker fallback works.
{
  const a = new FakeWorker('a', 'stall');
  useWorkers([a]);
  const pool = new MeshPool('u', 1);
  const t0 = Date.now();
  await pool.init(initMsg, { timeoutMs: 30 });
  assert.ok(Date.now() - t0 >= 25);
  assert.equal(a.terminated, true);
  assert.equal(pool.size, 1);
  assert.equal(pool.workers[0].constructor, LocalMeshWorker);
}

// 6. All workers fail and fallback init throws: rejects with a clear error.
{
  const a = new FakeWorker('a', 'error');
  useWorkers([a]);
  const pool = new MeshPool('u', 1);
  await assert.rejects(
    pool.init({ type: 'init', blocksJson: null, shapesJson: {}, biomesJson: [], models: {}, blockstates: {}, atlas: {}, mc263: {} }, { timeoutMs: 50 }),
    /Mesh worker initialization failed/,
  );
  assert.equal(pool.size, 0);
  assert.equal(pool.workers.length, 0);
}

// 7. Real in-thread pool (no Worker available) still initializes normally.
{
  useWorkers([]);
  const pool = new MeshPool('u', 2);
  assert.equal(pool.workers[0].constructor, LocalMeshWorker);
  await pool.init(initMsg, { timeoutMs: 500 });
  assert.equal(pool.size, 1);
  await wait(1);
}

console.log('test-mesh-pool-init: ALL PASS');
