// Loader wrapper test for the 26.3 Rust entity kernels.
// Run: node tests/test-loader-entity263.mjs
import fs from 'node:fs';

const root = new URL('../', import.meta.url).pathname;
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

check('wasm core loaded', api && api.impl === 'wasm', api && api.impl);
const e = api && api.entity;
check('entity wrapper exists', !!e);
if (e) {
  check('mobsTick is a function', typeof e.mobsTick === 'function');
  check('mobsHurt is a function', typeof e.mobsHurt === 'function');
  check('itemsTick is a function', typeof e.itemsTick === 'function');
  check('projectilesTick is a function', typeof e.projectilesTick === 'function');
  check('mobStride is a function', typeof e.mobStride === 'function');
  check('itemStride is a function', typeof e.itemStride === 'function');
  check('projStride is a function', typeof e.projStride === 'function');
  check('eventStride is a function', typeof e.eventStride === 'function');
  check('mobMaxHp is a function', typeof e.mobMaxHp === 'function');
  check('mob stride 32', e.mobStride() === 32, String(e.mobStride()));
  check('item stride 12', e.itemStride() === 12, String(e.itemStride()));
  check('proj stride 16', e.projStride() === 16, String(e.projStride()));
  check('event stride 12', e.eventStride() === 12, String(e.eventStride()));
  check('creeper max hp 20', e.mobMaxHp(50) === 20, String(e.mobMaxHp(50)));
  check('zombie max hp 20', e.mobMaxHp(54) === 20, String(e.mobMaxHp(54)));
  check('ender dragon max hp 200', e.mobMaxHp(63) === 200, String(e.mobMaxHp(63)));
  check('unknown mob max hp fallback 10', e.mobMaxHp(9999) === 10, String(e.mobMaxHp(9999)));
}

console.log(`loader-entity263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures) console.log('  FAIL ' + f);
  process.exit(1);
}
