// Host defaults, villager stock and raised entity caps for the live Rust
// entity bridge (entity-wasm263.js + rustcore/src/entity.rs).
// Run: node tests/test-entity-host263.mjs
import fs from 'node:fs';

const root = process.cwd() + '/';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();
const mod = await import('../app/js/local/vanilla26/entity-wasm263.js');
const {
  createEntityWasm263, ENTITY_MAX_MOBS, ENTITY_MAX_ITEMS, ENTITY_MAX_PROJ,
  ENTITY_SCRATCH, MOB, MOBX, ITEM, PROJ,
} = mod;

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('ok   ' + name); }
  else { fail++; console.error('FAIL ' + name + (detail ? ': ' + detail : '')); }
};

ok('wasm core loaded', api && api.impl === 'wasm', String(api && api.impl));
ok('host setup exports exist', typeof api.raw.entity_mobs_host_setup === 'function'
  && typeof api.raw.entity_mobs_villager_setup === 'function'
  && typeof api.raw.entity_mobs_host_reset === 'function');
ok('raised caps are 4096 each', ENTITY_MAX_MOBS === 4096 && ENTITY_MAX_ITEMS === 4096 && ENTITY_MAX_PROJ === 4096,
  `${ENTITY_MAX_MOBS}/${ENTITY_MAX_ITEMS}/${ENTITY_MAX_PROJ}`);
ok('scratch still fits the initial 56 MiB memory', ENTITY_SCRATCH.end <= 56 * 1024 * 1024,
  `${ENTITY_SCRATCH.end} > ${56 * 1024 * 1024}`);

const STONE = 1 << 4;
const getBlock = (x, y, z) => {
  if (x === 10 && z === 8 && y === 40) return 60 << 4; // farmland with air above
  return y <= 40 ? STONE : 0;
};
const tables = { solid: new Uint8Array(4096), sky: new Uint8Array(4096), opaque: new Uint8Array(4096) };
tables.solid[1] = 1; tables.opaque[1] = 1; tables.sky[1] = 1;
tables.solid[60] = 1;

const b = createEntityWasm263({ getBlock, isLoaded: () => true, tables });
ok('bridge ready', b.ready && !b.error, String(b.error));
ok('bridge exposes caps', b.caps && b.caps.mobs === 4096 && b.caps.items === 4096 && b.caps.proj === 4096 && b.caps.villagerSlots === 8,
  JSON.stringify(b.caps));
b.beginWorld(8.5, 41, 8.5);

const blankMob = (id, type, x, y, z, health = 20) => {
  const r = new Array(32).fill(0);
  r[MOB.ID] = id; r[MOB.TYPE] = type; r[MOB.X] = x; r[MOB.Y] = y; r[MOB.Z] = z;
  r[MOB.HEALTH] = health; r[MOB.AGE] = 1; r[MOB.ONGROUND] = 1;
  r[MOB.FUSE] = -1; r[MOB.SIZE] = -1; r[MOB.EGGT] = -1;
  return r;
};
const blankExtras = () => new Array(MOBX.LEN).fill(0);
const mobCtx = (extra = {}) => ({
  playerX: 8.5, playerY: 41, playerZ: 18.5, playerHealth: 1e9,
  tickN: 0, difficulty: 1, dim: 0, night: 0, raining: 0,
  rngState: 0x123456789abcn, nextEid: 9000,
  ...extra,
});

// ---- 1. player look direction reaches the enderman stare check ----
{
  const row = blankMob(20, 58, 8.5, 41, 8.5);
  const away = b.mobsTick([row], mobCtx({ extras: [blankExtras()] }));
  ok('enderman tick ok (look away)', away.rc >= 0 && !away.truncated, String(away.error || away.rc));
  ok('looking away does not anger the enderman', ((away.extras[0][MOBX.FLAGS] | 0) & 64) === 0,
    'flags=' + away.extras[0][MOBX.FLAGS]);
  const at = b.mobsTick([row], mobCtx({ playerYaw: 180, playerPitch: 0, extras: [blankExtras()] }));
  ok('enderman tick ok (look at)', at.rc >= 0, String(at.error || at.rc));
  ok('looking at the enderman angers it', ((at.extras[0][MOBX.FLAGS] | 0) & 64) !== 0,
    'flags=' + at.extras[0][MOBX.FLAGS]);
  const half = b.mobsTick([row], mobCtx({ playerYaw: 90, playerPitch: 0, extras: [blankExtras()] }));
  ok('looking sideways still does not anger it', ((half.extras[0][MOBX.FLAGS] | 0) & 64) === 0,
    'flags=' + half.extras[0][MOBX.FLAGS]);
}

// ---- 2. mobGriefing + villager stock wire into the farmer ----
{
  const row = blankMob(40, 120, 8.5, 41, 8.5);
  const extras = [blankExtras()];
  const stock = [[{ id: 295, count: 5 }]]; // 5 wheat seeds -> plant one
  const on = b.mobsTick([row], mobCtx({
    extras, mobGriefing: true, villagers: stock,
    playerX: 8.5, playerY: 41, playerZ: 15.5,
  }));
  const planted = (on.events || []).find((e) => (e[0] | 0) === 14);
  ok('farmer tick ok (griefing on)', on.rc >= 0, String(on.error || on.rc));
  ok('farmer plants a crop when mobGriefing is on', !!planted && planted[1] === 10 && planted[2] === 41 && planted[3] === 8 && (planted[4] | 0) === (59 << 4),
    JSON.stringify(on.events));
  ok('farmer seed stock is debited in the bridge result', JSON.stringify(on.villagers && on.villagers[0]) === JSON.stringify([[295, 4]]),
    JSON.stringify(on.villagers));

  const off = b.mobsTick([row], mobCtx({
    extras: [blankExtras()], mobGriefing: false, villagers: [[{ id: 295, count: 5 }]],
    playerX: 8.5, playerY: 41, playerZ: 15.5,
  }));
  const plantedOff = (off.events || []).find((e) => (e[0] | 0) === 14);
  ok('farmer does not plant when mobGriefing is off', !plantedOff, JSON.stringify(off.events));
  ok('farmer stock is untouched when mobGriefing is off', JSON.stringify(off.villagers && off.villagers[0]) === JSON.stringify([[295, 5]]),
    JSON.stringify(off.villagers));
}

// ---- 3. caps: more than the old 512 rows survive each kernel ----
{
  const N = 600;
  // items
  const itemRows = [];
  for (let i = 0; i < N; i++) {
    const r = new Array(12).fill(0);
    r[ITEM.ID] = 1000 + i; r[ITEM.X] = 8.5 + (i % 10) * 0.1; r[ITEM.Y] = 42;
    r[ITEM.Z] = 8.5 + Math.floor(i / 10) * 0.01; r[ITEM.AGE] = 5;
    r[ITEM.ITEMID] = 1; r[ITEM.COUNT] = 1; r[ITEM.DAMAGE] = 0;
    itemRows.push(r);
  }
  const ir = b.itemsTick(itemRows, { playerX: 100, playerY: 41, playerZ: 100, playerHealth: 20, gameMode: 0 });
  ok('600 item rows all ticked', ir.rc === 0 && !ir.truncated && ir.rows.length === N,
    `rc=${ir.rc} rows=${ir.rows.length} truncated=${ir.truncated} err=${ir.error || ''}`);

  // projectiles
  const projRows = [];
  for (let i = 0; i < N; i++) {
    const r = new Array(16).fill(0);
    r[PROJ.KIND] = 0; r[PROJ.X] = 8.5 + (i % 10) * 0.1; r[PROJ.Y] = 50;
    r[PROJ.Z] = 8.5 + Math.floor(i / 10) * 0.01; r[PROJ.BASEDMG] = 2; r[PROJ.FROMPLAYER] = 1;
    projRows.push(r);
  }
  const pr = b.projectilesTick(projRows, { playerX: 100, playerY: 41, playerZ: 100, playerHealth: 20 });
  ok('600 projectile rows all ticked', pr.rc === 0 && !pr.truncated && pr.rows.length === N,
    `rc=${pr.rc} rows=${pr.rows.length} truncated=${pr.truncated} err=${pr.error || ''}`);

  // mobs
  const mobRows = [], extras = [];
  for (let i = 0; i < N; i++) {
    mobRows.push(blankMob(2000 + i, 90, 4.5 + (i % 20) * 0.4, 41, 4.5 + Math.floor(i / 20) * 0.4, 10));
    extras.push(blankExtras());
  }
  const mr = b.mobsTick(mobRows, mobCtx({ extras, playerX: 8.5, playerY: 41, playerZ: 8.5 }));
  ok('600 mob rows all ticked', mr.rc === 0 && !mr.truncated && mr.rows.length >= N,
    `rc=${mr.rc} rows=${mr.rows.length} truncated=${mr.truncated} err=${mr.error || ''}`);
  ok('all 600 mob ids came back', mr.rows.filter((r) => r[MOB.ID] >= 2000 && r[MOB.ID] < 2000 + N).length === N);

  // explicit truncation is reported (no silent drop)
  const over = [];
  for (let i = 0; i <= ENTITY_MAX_ITEMS; i++) {
    const r = new Array(12).fill(0);
    r[ITEM.ID] = 5000 + i; r[ITEM.X] = 8.5; r[ITEM.Y] = 42; r[ITEM.Z] = 8.5;
    r[ITEM.AGE] = 5; r[ITEM.ITEMID] = 1; r[ITEM.COUNT] = 1;
    over.push(r);
  }
  const or = b.itemsTick(over, { playerX: 100, playerY: 41, playerZ: 100, playerHealth: 20, gameMode: 0 });
  ok('overflowing rows are reported as truncated', or.rc === 0 && or.truncated === 1 && or.rows.length === ENTITY_MAX_ITEMS,
    `rc=${or.rc} rows=${or.rows.length} truncated=${or.truncated}`);
  ok('truncation is counted in stats', (b.stats.items.truncated | 0) === 1, String(b.stats.items.truncated));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
