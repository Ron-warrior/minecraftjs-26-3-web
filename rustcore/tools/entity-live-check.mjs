// entity-live-check.mjs — production entity bridge smoke + parity check.
//
//   node rustcore/tools/entity-live-check.mjs
//
// Uses the real live bridge (app/js/local/vanilla26/entity-wasm263.js) through
// mcrsSync() on a synthetic flat world. It checks that the production path
// (not the raw harness pointers) ticks items, projectiles and mobs, compacts
// rows, returns events/state, and accounts stats truthfully. entity-diff.mjs
// stays the full bit-for-bit Rust-vs-JS comparison.
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));

globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(ROOT + 'app/mcrs/loader.js');
const api = await loadMcrs();
const { initBlocks, blocks, blocksByName } = await import(ROOT + 'app/js/world/blocks.js');
initBlocks(load('app/data/blocks.json'), load('app/data/blockCollisionShapes.json'));
const { createEntityWasm263, MOB, ITEM, PROJ } = await import(ROOT + 'app/js/local/vanilla26/entity-wasm263.js');

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('ok   ' + name); }
  else { fail++; console.error('FAIL ' + name + (detail ? ' — ' + detail : '')); }
};

if (!api || api.impl !== 'wasm' || !api.entity) {
  ok('wasm core with entity wrapper loads', false, String(api && api.impl));
  process.exit(1);
}
ok('wasm core with entity wrapper loads', true);

const S = (id, meta = 0) => (((id << 4) | (meta & 15)) & 0xffff);
const STONE = S(blocksByName.stone.id);
const FLOOR_Y = 64;
const getBlock = (x, y, z) => (y <= FLOOR_Y ? STONE : 0);
const bridge = createEntityWasm263({ getBlock, isLoaded: () => true, blocks });
ok('bridge ready', bridge.ready === true, String(bridge.error));
ok('bridge stats start at zero', bridge.stats.items.calls === 0 && bridge.stats.mobs.rust === 0);

const px = 8.5, py = 65, pz = 8.5;
const bounds = bridge.beginWorld(px, py, pz);
ok('beginWorld reports paged loaded-world coverage', !!bounds && bounds.world === 'paged' && bounds.x0 <= -30000000 && bounds.x1 >= 30000000);
ok('covers inside', bridge.covers(px, py, pz) === true);
ok('covers far loaded-world coord (no fixed window)', bridge.covers(100000, py, -250000) === true);
ok('does not claim coverage for non-finite coords', bridge.covers(NaN, py, pz) === false);

// ---- item entities: motion, pickup event, row compaction ----
{
  const r0 = new Array(12).fill(0);
  r0[ITEM.ID] = 101; r0[ITEM.X] = 8.5; r0[ITEM.Y] = 66; r0[ITEM.Z] = 8.5;
  r0[ITEM.VX] = 0; r0[ITEM.VY] = 0; r0[ITEM.VZ] = 0; r0[ITEM.AGE] = 3;
  r0[ITEM.ITEMID] = 1; r0[ITEM.COUNT] = 1; r0[ITEM.DAMAGE] = 0;
  let res = bridge.itemsTick([r0], { playerX: px, playerY: py, playerZ: pz, playerHealth: 20, gameMode: 0 });
  ok('items tick rc 0', res.rc === 0, String(res.error || res.rc));
  ok('item row stays one row', res.rows.length === 1);
  ok('item falls with gravity', res.rows[0][ITEM.Y] < 66, String(res.rows[0][ITEM.Y]));
  ok('item age increments', res.rows[0][ITEM.AGE] === 4, String(res.rows[0][ITEM.AGE]));
  ok('no events while falling', res.events.length === 0);
  ok('items rust stat increments', bridge.stats.items.calls === 1 && bridge.stats.items.rust === 1 && bridge.stats.items.entities === 1);

  // Pickup: already past the 10-tick delay and within 1 block of the player.
  const r1 = new Array(12).fill(0);
  r1[ITEM.ID] = 102; r1[ITEM.X] = px; r1[ITEM.Y] = py - 0.2; r1[ITEM.Z] = pz;
  r1[ITEM.AGE] = 11; r1[ITEM.ITEMID] = 1; r1[ITEM.COUNT] = 3; r1[ITEM.DAMAGE] = 0;
  res = bridge.itemsTick([r1], { playerX: px, playerY: py, playerZ: pz, playerHealth: 20, gameMode: 0 });
  ok('pickup compacts the row away', res.rc >= 0 && res.rows.length === 0, JSON.stringify(res));
  ok('pickup event emitted', res.events.length === 1 && res.events[0][0] === 10 && res.events[0][1] === 1 && res.events[0][2] === 0);
}

// ---- projectiles: arrow falls, snowball moves ----
{
  const a = new Array(16).fill(0);
  a[PROJ.KIND] = 0; a[PROJ.X] = 8.5; a[PROJ.Y] = 68; a[PROJ.Z] = 8.5; a[PROJ.VY] = -0.1;
  a[PROJ.BASEDMG] = 2; a[PROJ.FROMPLAYER] = 1;
  const res = bridge.projectilesTick([a], { playerX: px, playerY: py, playerZ: pz, playerHealth: 20 });
  ok('projectile tick rc 0', res.rc === 0, String(res.error || res.rc));
  ok('arrow integrated downward', res.rows.length === 1 && res.rows[0][PROJ.Y] < 68, JSON.stringify(res.rows[0]));
  ok('proj rust stat increments', bridge.stats.proj.calls === 1 && bridge.stats.proj.rust === 1);
}

// ---- mobs: creeper row, hurt, stats, rng in/out ----
{
  const m = new Array(32).fill(0);
  m[MOB.ID] = 201; m[MOB.TYPE] = 50; m[MOB.X] = 12.5; m[MOB.Y] = 65; m[MOB.Z] = 12.5;
  m[MOB.HEALTH] = 20;
  m[MOB.FUSE] = -1; m[MOB.SIZE] = -1; m[MOB.EGGT] = -1;
  m[MOB.ONGROUND] = 1;
  const rng0 = 0x123456789abcn;
  const ctx = {
    playerX: px, playerY: py, playerZ: pz, playerHealth: 20,
    tickN: 1, difficulty: 1, dim: 0, night: 0, raining: 0,
    rngState: rng0, nextEid: 300,
  };
  const res = bridge.mobsTick([m], ctx);
  ok('mobs tick rc 0', res.rc === 0, String(res.error || res.rc));
  ok('mob row kept', res.rows.length === 1 && res.rows[0][MOB.ID] === 201);
  ok('mob age increments', res.rows[0][MOB.AGE] === 1, String(res.rows[0][MOB.AGE]));
  ok('mob rng type is bigint', typeof res.rngState === 'bigint');
  ok('mob nextEid returned', res.nextEid === 300);
  ok('mob health returned', res.playerHealth === 20);
  ok('mobs rust stat increments', bridge.stats.mobs.calls === 1 && bridge.stats.mobs.rust === 1 && bridge.stats.mobs.entities === 1);
  // A passive mob wanders, drawing from the shared RNG; check the bridge
  // passes that state in and out instead of resetting it every call.
  const pig = new Array(32).fill(0);
  pig[MOB.ID] = 202; pig[MOB.TYPE] = 90; pig[MOB.X] = 12.5; pig[MOB.Y] = 65; pig[MOB.Z] = 12.5;
  pig[MOB.HEALTH] = 10; pig[MOB.ONGROUND] = 1; pig[MOB.FUSE] = -1; pig[MOB.SIZE] = -1; pig[MOB.EGGT] = -1;
  let rngNow = rng0, rowNow = pig;
  let loopOk = true;
  for (let t = 1; t <= 120; t++) {
    const rr = bridge.mobsTick([rowNow], { ...ctx, tickN: t, rngState: rngNow });
    if (rr.rc < 0 || !rr.rows.length) { ok('repeated mob ticks rc 0', false, String(rr.error || rr.rc)); loopOk = false; break; }
    rngNow = rr.rngState; rowNow = rr.rows[0];
  }
  if (loopOk) ok('repeated mob ticks rc 0', true);
  ok('mob rng advances over ticks', rngNow !== rng0);

  const h = bridge.mobsHurt([rowNow.slice()], 0, 6, px, pz, 1, 0, 0, 0, 0);
  ok('mobsHurt rc 0 and numeric health', h.rc === 0 && Number.isFinite(h.health), JSON.stringify(h).slice(0, 200));
  ok('mobsHurt reflects damage', h.health < 10, String(h.health));
}

// ---- JS accounting hook + graceful failure ----
{
  bridge.markJs('items');
  ok('markJs counts JS selection', bridge.stats.items.js === 1);
  const bad = createEntityWasm263({ getBlock, api: { impl: 'js' } });
  ok('bad core reports not ready', bad.ready === false && !!bad.error);
  const r = bad.itemsTick([], {});
  ok('bad core falls back', r.rc === -1 && bad.stats.items.fallback === 1);
  ok('registration table sanity', blocks[blocksByName.stone.id].name === 'stone' && typeof MOB.DEAD === 'number' && typeof ITEM.DEAD === 'number');
}

console.log(`entity-live-check: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
