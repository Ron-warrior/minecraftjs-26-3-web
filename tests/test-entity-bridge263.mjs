// Focused test for the live Rust entity bridge (entity-wasm263.js).
// Run: node tests/test-entity-bridge263.mjs
import fs from 'node:fs';

const root = process.cwd() + '/';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs, mcrsSync } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();
const { createEntityWasm263, ENTITY_SCRATCH, MOB, ITEM, PROJ } = await import('../app/js/local/vanilla26/entity-wasm263.js');

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('ok   ' + name); }
  else { fail++; console.error('FAIL ' + name + (detail ? ': ' + detail : '')); }
};

ok('wasm core loaded', api && api.impl === 'wasm', String(api && api.impl));
ok('raw entity exports exist', typeof api.raw.entity_mobs_tick === 'function' && typeof api.raw.entity_items_tick === 'function');
const mem = api.mcrsMemory();
ok('scratch fits in initial memory', ENTITY_SCRATCH.end <= mem.buffer.byteLength,
  `${ENTITY_SCRATCH.end} <= ${mem.buffer.byteLength}`);
ok('scratch does not overlap sim end', ENTITY_SCRATCH.base >= 30 * 1024 * 1024 + 1544 * 1024);
ok('paged scratch (sections + extras + raised caps) under 24 MiB', ENTITY_SCRATCH.bytes < 24 * 1024 * 1024, String(ENTITY_SCRATCH.bytes));

// Simple world: stone floor at y=40, air everywhere else. Player far away
// for item/projectile tests (no magnet/pickup).
const getBlock = (x, y, z) => (y <= 40 ? (1 << 4) : 0);
const tables = { solid: new Uint8Array(4096), sky: new Uint8Array(4096), opaque: new Uint8Array(4096) };
tables.solid[1] = 1; tables.opaque[1] = 1; tables.sky[1] = 1;

const b = createEntityWasm263({ getBlock, isLoaded: () => true, tables });
ok('bridge ready', b.ready && !b.error, String(b.error));
ok('stats start at zero', b.stats.mobs.calls === 0 && b.stats.items.calls === 0 && b.stats.proj.calls === 0);

const bounds = b.beginWorld(8.5, 41, 8.5);
ok('beginWorld returns paged loaded-world bounds', bounds && bounds.world === 'paged' && bounds.x0 <= -30000000 && bounds.x1 >= 30000000 && bounds.y0 <= -64 && bounds.y1 >= 319,
  JSON.stringify(bounds));
ok('covers any finite coordinate (no fixed window)', b.covers(8, 41, 8) && b.covers(1000000, 41, -1000000) && !b.covers(NaN, 41, 8));

// ---- items: fall onto the stone floor, then pickup near the player ----
{
  let rows = [[1, 8.5, 45, 8.5, 0, 0, 0, 0, 0, 1, 1, 0]];
  let r;
  for (let i = 0; i < 120; i++) { r = b.itemsTick(rows, { playerX: 100, playerY: 41, playerZ: 100, playerHealth: 20, gameMode: 0 }); rows = r.rows; }
  ok('item tick rc ok', r.rc >= 0, String(r.rc));
  ok('item falls to floor top y=41', r.rows.length === 1 && Math.abs(r.rows[0][ITEM.Y] - 41) < 1e-9, JSON.stringify(r.rows[0]));
  ok('item age advanced', r.rows[0][ITEM.AGE] === 120, String(r.rows[0][ITEM.AGE]));
  ok('items stats counted rust calls', b.stats.items.rust === 120 && b.stats.items.entities === 120 && b.stats.items.calls === 120,
    JSON.stringify(b.stats.items));

  // Pickup at the player position (age > 10).
  const near = [[2, 8.5, 41, 8.5, 0, 0, 0, 20, 0, 3, 2, 0]];
  const p = b.itemsTick(near, { playerX: 8.5, playerY: 41, playerZ: 8.5, playerHealth: 20, gameMode: 0 });
  ok('item pickup event', p.events.length === 1 && p.events[0][0] === 10 && p.events[0][1] === 3 && p.events[0][2] === 0,
    JSON.stringify(p.events));
  ok('picked item row removed', p.rows.length === 0, JSON.stringify(p.rows));
}

// ---- projectiles: snowball falls and hits the floor ----
{
  let row = [1, 8.5, 45, 8.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; // kind 1 = snowball
  let hit = null;
  for (let i = 0; i < 60 && !hit; i++) {
    const r = b.projectilesTick([row], { playerX: 100, playerY: 41, playerZ: 100, playerHealth: 20 });
    ok('projectile rc ok #' + i, r.rc >= 0);
    const ev = r.events.find((e) => e[0] === 7);
    if (ev) { hit = ev; ok('snowball hit removes row', r.rows.length === 0); break; }
    ok('projectile row still live #' + i, r.rows.length === 1);
    row = r.rows[0];
  }
  ok('snowball produced hit event 7', !!hit && hit[1] === 1, JSON.stringify(hit));
  ok('proj stats counted', b.stats.proj.rust > 0 && b.stats.proj.events >= 1, JSON.stringify(b.stats.proj));
}

// ---- mobs: creeper row ticks, takes damage through mobsHurt ----
{
  const row = new Array(32).fill(0);
  row[MOB.FUSE] = -1; row[MOB.SIZE] = -1; row[MOB.EGGT] = -1;
  row[MOB.ID] = 7; row[MOB.TYPE] = 50; row[MOB.X] = 12.5; row[MOB.Y] = 41; row[MOB.Z] = 8.5;
  row[MOB.HEALTH] = 20;
  const ctx = { playerX: 8.5, playerY: 41, playerZ: 8.5, playerHealth: 20, tickN: 0, difficulty: 1, dim: 0, night: 0, raining: 0, rngState: 12345n, nextEid: 10 };
  const t = b.mobsTick([row], ctx);
  ok('mob tick rc ok', t.rc >= 0, String(t.rc) + ' ' + (t.error || ''));
  ok('mob row survives with age 1', t.rows.length === 1 && t.rows[0][MOB.ID] === 7 && t.rows[0][MOB.AGE] === 1, JSON.stringify(t.rows[0]));
  ok('mob rng state advances', typeof t.rngState === 'bigint');
  const h = b.mobsHurt(t.rows, 0, 5, 8.5, 8.5, 1);
  ok('mobsHurt reduces health', h.rc === 0 && Math.abs(h.health - 15) < 1e-9, JSON.stringify(h));
  ok('mobsHurt returns updated rows', h.rows.length === 1 && Math.abs(h.rows[0][MOB.HEALTH] - 15) < 1e-9, JSON.stringify(h.rows[0]));
  ok('mobs stats counted', b.stats.mobs.rust === 1 && b.stats.mobs.entities === 2, JSON.stringify(b.stats.mobs));
}

// ---- graceful failure when the core has no entity exports ----
{
  const bad = createEntityWasm263({ getBlock, api: { impl: 'wasm', mcrsMemory: () => mem } });
  ok('bridge not ready without exports', !bad.ready && !!bad.error, String(bad.error));
  const r = bad.itemsTick([[1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0]], {});
  ok('failed tick returns rc -1 and counts fallback', r.rc === -1 && bad.stats.items.fallback === 1, JSON.stringify(bad.stats.items));
  bad.markJs('mobs');
  ok('markJs counts JS path', bad.stats.mobs.js === 1);
}

console.log(`entity bridge: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
