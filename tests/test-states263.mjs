// 26.3 state-table round-trip and invariant tests.
// Run: node tests/test-states263.mjs
import fs from 'node:fs';
import {
  decode, encode, blockRange, defaultCombo, defaultState, isAirState, statesForBlock,
} from '../app/js/protocol/mc-states.js';

const root = new URL('../', import.meta.url).pathname;
const data = JSON.parse(fs.readFileSync(root + 'app/data/mc263-states.json', 'utf8'));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

check('block count', data.blocks.length === 1286, String(data.blocks.length));
check('state count', data.states === 35723, String(data.states));
check('family count', data.families.length === 117, String(data.families.length));

// Contiguous, non-overlapping state ranges covering 0..35722 exactly once.
let next = 0, ranges = 0;
for (const [name, , , start, count] of data.blocks) {
  check('range start ' + name, start === next, `${start} != ${next}`);
  check('range positive ' + name, count > 0 && Number.isInteger(count), String(count));
  next += count;
  ranges++;
}
check('ranges cover registry', next === 35723, String(next));
check('range count', ranges === 1286, String(ranges));

// Every state decodes and re-encodes to the same id, with every property
// resolved and inside its family's value list.
let roundTrips = 0;
for (const [name, fam, defLocal, start, count] of data.blocks) {
  const props = data.families[fam];
  for (let id = start; id < start + count; id++) {
    const d = decode(data, id);
    check('decode block ' + id, d.block === name, `${d.block} != ${name}`);
    check('decode combo size ' + id, Object.keys(d.combo).length === props.length);
    const e = encode(data, name, d.combo);
    if (e !== id) {
      check('roundtrip ' + name + ' ' + id, false, `-> ${e}`);
      break;
    }
    roundTrips++;
  }
  check('default in range ' + name, start + defLocal >= start && start + defLocal < start + count);
  check('default combo ' + name, Object.keys(defaultCombo(data, name)).length === props.length);
  check('default state ' + name, defaultState(data, name) === start + defLocal);
}
check('all states round-trip', roundTrips === 35723, String(roundTrips));

// Known anchors.
check('air', decode(data, 0).block === 'air' && isAirState(data, 0));
check('stone id', decode(data, 1).block === 'stone' && encode(data, 'stone') === 1);
check('grass default', decode(data, defaultState(data, 'grass_block')).block === 'grass_block');
{
  const snowy = decode(data, defaultState(data, 'grass_block')).combo.snowy;
  const other = snowy === 'true' ? 'false' : 'true';
  const id = encode(data, 'grass_block', { snowy: other });
  check('grass property encode', decode(data, id).combo.snowy === other, `${snowy} -> ${other} -> ${decode(data, id).combo.snowy}`);
}
check('grass range', blockRange(data, 'grass_block').count === 2);
check('statesForBlock', statesForBlock(data, 'grass_block').length === 2);
check('unknown block', blockRange(data, 'not_a_block_263') === null);

// Air set is exactly air/cave_air/void_air.
let airCount = 0;
for (let id = 0; id < 35723; id++) if (isAirState(data, id)) airCount++;
check('air states', airCount === 3, String(airCount));

// Every family value name is unique within its property.
for (const fam of data.families) {
  for (const [prop, vals] of fam) {
    check('unique values ' + prop, new Set(vals).size === vals.length);
    check('non-empty values ' + prop, vals.length > 0);
  }
}

console.log(`states263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
