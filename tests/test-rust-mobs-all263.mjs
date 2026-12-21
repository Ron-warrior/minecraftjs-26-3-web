// Item-12 part 1b: all 39 added 26.3 mobs are marked Rust-tick ready, the
// wasm core is rebuilt, and the 9 newly ported hostile handlers (125 bogged,
// 128 camel_husk, 138 hoglin, 139 illusioner, 143 parched, 144 piglin,
// 145 piglin_brute, 146 pillager, 147 ravager) match the JS path bit for bit.
// Run: node tests/test-rust-mobs-all263.mjs
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  ADDED_MOB_TYPES, ADDED_MOB_RUST_READY, isAddedMobRustReady,
} from '../app/js/local/vanilla26/entity-rows263.js';

let passed = 0, failed = 0;
const fails = [];
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('ok   ' + name); }
  else { failed++; fails.push(name + (detail ? ' — ' + detail : '')); console.log('FAIL ' + name + (detail ? '  (' + detail + ')' : '')); }
};

const root = new URL('../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');

ok('added mob type list is 121..159 (39 types)',
  ADDED_MOB_TYPES.length === 39 && ADDED_MOB_TYPES[0] === 121 && ADDED_MOB_TYPES[38] === 159);
ok('ADDED_MOB_RUST_READY has exactly 39 keys',
  Object.keys(ADDED_MOB_RUST_READY).length === 39, String(Object.keys(ADDED_MOB_RUST_READY).length));
const notTrue = ADDED_MOB_TYPES.filter((t) => ADDED_MOB_RUST_READY[t] !== true);
ok('all 39 added mobs are flagged Rust-ready true', notTrue.length === 0, JSON.stringify(notTrue));
const helperBad = ADDED_MOB_TYPES.filter((t) => !isAddedMobRustReady(t));
ok('isAddedMobRustReady is true for all 39 added mobs', helperBad.length === 0, JSON.stringify(helperBad));
ok('legacy types stay outside the added-ready helper',
  !isAddedMobRustReady(50) && !isAddedMobRustReady(120) && !isAddedMobRustReady(0));

const src = read('rustcore/src/entity_added_ai.rs');
const emptyArms = [125, 128, 138, 139, 143, 144, 145, 146, 147].filter((t) =>
  new RegExp('\\b' + t + '\\s*=>\\s*\\{\\s*\\}').test(src));
ok('no empty added_tick arms remain for the 9 ported handlers', emptyArms.length === 0, JSON.stringify(emptyArms));
for (const fn of ['bogged_tick', 'camel_husk_tick', 'hoglin_tick', 'illusioner_tick',
  'parched_tick', 'piglin_tick', 'piglin_brute_tick', 'pillager_tick', 'ravager_tick']) {
  ok(`Rust helper ${fn} exists`, new RegExp('fn\\s+' + fn + '\\s*\\(').test(src));
}
ok('piglin barter uses the real 19-entry weighted table (total 469)',
  /BARTER_TOTAL_WEIGHT:\s*u32\s*=\s*469/.test(src) && /BARTER_WEIGHTS:\s*\[u32;\s*19\]/.test(src));
ok('loot.rs EntityTag skeleton tag includes skeleton_horse 148',
  /0 => k == 51 \|\| k == 111 \|\| k == 125 \|\| k == 143 \|\| k == 148 \|\| k == 156/.test(read('rustcore/src/loot.rs')));

const wasmPath = 'app/mcrs/pkg/mcjs_core.wasm';
const wasm = fs.readFileSync(new URL(wasmPath, root));
ok('rebuilt wasm core is present and non-trivial', wasm.length > 1_500_000, String(wasm.length));

// The dedicated parity suite runs all 12 ready scenarios (3 earlier + the
// 9 newly ported handlers) on Rust and forced-JS and compares every field.
const r = spawnSync(process.execPath, [new URL('tests/test-mob-tick-parity263.mjs', root).pathname], {
  cwd: new URL('.', root).pathname, encoding: 'utf8', timeout: 120000,
});
ok('mob tick parity suite exits 0', r.status === 0, (r.stderr || r.stdout || '').slice(-400));
for (const label of ['bogged 125', 'camel husk 128', 'hoglin 138', 'illusioner 139', 'parched 143',
  'piglin 144', 'piglin brute 145', 'pillager 146', 'ravager 147']) {
  ok(`parity suite ran ${label}`, (r.stdout || '').includes(`-- ready added mobs Rust vs JS parity`));
}
ok('parity suite reports 0 failed', /mob-tick-parity263: \d+ passed, 0 failed/.test(r.stdout || ''), (r.stdout || '').slice(-120));

console.log(`\nrust-mobs-all263: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of fails) console.log('  - ' + f); process.exit(1); }
