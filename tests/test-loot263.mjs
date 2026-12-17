// Rust vs JS parity for real 26.3 mob loot tables (all mob types, flags,
// looting, burning/smelt, sheep colour/sheared, slime size, frog variants,
// skeleton killer, lightning/projectile damage, elder guardian, wither).
// Run: node tests/test-loot263.mjs
import fs from 'node:fs';
import { rollMobLoot, lootTableForMob } from '../app/js/local/vanilla26/loot263.js';

const root = process.cwd() + '/';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();
if (!api || api.impl !== 'wasm' || !api.raw) {
  console.error('wasm core unavailable');
  process.exit(1);
}
const raw = api.raw;
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) pass++;
  else { fail++; console.error('FAIL ' + name + (detail ? ' — ' + detail : '')); }
};
const mem = api.mcrsMemory();
const BASE = 30 * 1024 * 1024 + 1544 * 1024;
const CTX = BASE;
const RNGP = BASE + 256;
const DROPP = BASE + 512;
const CNTP = BASE + 32768;
const ctxBuf = new Float64Array(mem.buffer, CTX, 16);
const rngBuf = new BigUint64Array(mem.buffer, RNGP, 1);
const dropBuf = new Float64Array(mem.buffer, DROPP, 512 * 4);
const cntBuf = new Uint32Array(mem.buffer, CNTP, 2);

function rustRoll(tableId, ctx, seed) {
  for (let i = 0; i < 16; i++) ctxBuf[i] = Number(ctx[i] || 0);
  rngBuf[0] = BigInt(seed) & ((1n << 48n) - 1n);
  const n = raw.entity_loot_roll(tableId, CTX, RNGP, DROPP, 512, CNTP) | 0;
  const cnt = cntBuf[0];
  const drops = [];
  for (let i = 0; i < Math.min(cnt, n, 512); i++) {
    drops.push([dropBuf[i * 4], dropBuf[i * 4 + 1], dropBuf[i * 4 + 2], dropBuf[i * 4 + 3]]);
  }
  return { drops, rngState: rngBuf[0], count: cnt };
}
const jsDrops = (r) => r.drops.map((d) => [d.id, d.count, d.damage, d.potion]);

const allTypes = [...Array.from({ length: 20 }, (_, i) => 50 + i), ...Array.from({ length: 31 }, (_, i) => 90 + i)];
const seeds = [1n, 12345n, 0x123456789abcn, 987654321n, 4242424242n];

// Table mapping parity for every live mob type (plus withered skeleton / elder).
for (const t of allTypes) {
  for (const f of (t === 51 || t === 68 ? [0, 1, 2] : [0])) {
    const rt = raw.entity_loot_table_for_mob(t, f) | 0;
    const jt = lootTableForMob(t, f);
    ok('table map type ' + t + ' flags ' + f, rt === jt && rt >= 0, `${rt} vs ${jt}`);
  }
}

// Context matrix covering all special conditions/modifiers.
const contexts = [];
for (const t of allTypes) {
  contexts.push([t, 1, 0, 0, 0, 0, 0, 0, 1, 0, 51, 51, 0, 1, 0, 1]);
  contexts.push([t, 1, 3, 1, 1, 0, 3, 0, 2, 0, 0, 0, 0, 0, 1, 3]);
  contexts.push([t, 0, 0, 1, 0, 1, 15, 1, 4, 118, 0, 0, 200, 0, 2, 2]);
}
// Sheep all colours, sheared/unsheared.
for (let col = 0; col < 16; col++) {
  contexts.push([91, 1, 2, 0, 0, 0, col, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
  contexts.push([91, 1, 0, 1, 1, 0, col, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
}
// Slime/magma frog variants and cube sizes.
for (let fv = 1; fv <= 3; fv++) {
  contexts.push([55, 1, 2, 0, 0, 0, 0, 0, 2, 0, 0, 0, 200, 0, fv, 0]);
  contexts.push([62, 1, 2, 0, 0, 0, 0, 0, 1, 0, 0, 0, 200, 0, fv, 0]);
}
// Special mobs: witch (rolls 1..3), elder guardian, stray tipped arrow, turtle lightning.
contexts.push([68, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
contexts.push([68, 1, 3, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 2]);
contexts.push([111, 1, 3, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
contexts.push([102, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 2]);
contexts.push([66, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
// Normal skeleton and guardian (flags 0) plus wither/elder flags 1/2.
for (const fl of [0, 1, 2]) {
  contexts.push([51, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, fl]);
  contexts.push([68, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, fl]);
}

let compared = 0, nondrop = 0;
for (const ctx of contexts) {
  const type = ctx[0] | 0;
  const flags = (ctx.length > 16 ? (ctx[16] | 0) : ((type === 51 ? 1 : 0) | (type === 68 ? 2 : 0))) & 3;
  const tid = lootTableForMob(type, flags);
  for (const seed of seeds) {
    const ctx17 = ctx.slice();
    ctx17[16] = flags;
    const jr = rollMobLoot(ctx17, seed);
    const rr = rustRoll(tid, ctx17, seed);
    const jd = jsDrops(jr);
    let same = jd.length === rr.drops.length && jr.rngState === rr.rngState;
    for (let i = 0; same && i < jd.length; i++) {
      for (let k = 0; k < 4; k++) if (jd[i][k] !== rr.drops[i][k]) same = false;
    }
    if (!same) {
      ok(`loot parity type ${type} ctx ${ctx.slice(0, 16).join(',')} seed ${seed}`, false,
        `JS ${JSON.stringify(jd)} rng ${jr.rngState} vs Rust ${JSON.stringify(rr.drops)} rng ${rr.rngState}`);
      break;
    }
    compared++;
    if (!jd.length) nondrop++;
  }
}
ok('loot parity compared many cases', compared >= 600, String(compared));
ok('loot matrix includes both drops and no drops', nondrop > 0 && nondrop < compared, `${nondrop}/${compared}`);

// Known real table facts (smoke checks beyond Rust==JS).
{
  const c = [50, 1, 0, 0, 0, 0, 0, 0, 1, 0, 51, 0, 0, 0, 0, 0, 0];
  let foundDisc = false;
  for (let s = 1n; s < 5000n && !foundDisc; s++) {
    const r = rollMobLoot(c, s);
    if (r.drops.some((d) => d.id >= 2256 && d.id <= 2267)) foundDisc = true;
  }
  ok('creeper killed by skeleton drops a music disc', foundDisc);
  const burnPig = [90, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0];
  let cooked = false, raw = false;
  for (let s = 1n; s < 200n; s++) {
    const r = rollMobLoot(burnPig, s);
    if (r.drops.some((d) => d.id === 320)) cooked = true;
    if (r.drops.some((d) => d.id === 319)) raw = true;
  }
  ok('burning pig death smelts porkchop (26.3 furnace_smelt)', cooked && !raw);
  let redWool = false;
  const redSheep = [91, 1, 0, 0, 0, 0, 14, 0, 1, 0, 0, 0, 0, 0, 0, 0];
  for (let s = 1n; s < 80n; s++) {
    if (rollMobLoot(redSheep, s).drops.some((d) => d.id === 35 && d.damage === 14)) redWool = true;
  }
  ok('red sheep drops red wool meta 14', redWool);
  const normSk = [51, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0];
  let skNormal = false, skWither = false;
  for (let s = 1n; s < 80n; s++) {
    if (rollMobLoot(normSk, s).drops.some((d) => d.id === 262 || d.id === 352)) skNormal = true;
    const wc = normSk.slice(); wc[16] = 1;
    if (rollMobLoot(wc, s).drops.some((d) => d.id === 397)) skWither = true;
  }
  ok('normal skeleton drops arrow/bone; wither skeleton drops skull', skNormal && skWither);
  const stray = [111, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0];
  let slowArrow = false;
  for (let s = 1n; s < 200n; s++) {
    if (rollMobLoot(stray, s).drops.some((d) => d.id === 440 && d.damage === 8202 && d.potion === 8202)) slowArrow = true;
  }
  ok('stray drops slowness tipped arrow 440:8202', slowArrow);
}

console.log(`loot263 parity: ${pass} passed, ${fail} failed (${compared} roll cases compared)`);
process.exit(fail ? 1 : 0);
