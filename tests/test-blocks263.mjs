// Native 26.3 block registry tests.
// Run: node tests/test-blocks263.mjs
import fs from 'node:fs';
import {
  initBlocks263, getBlock263, getBlock263ByName, blockForState, blockIdForState,
  isAir263, airStateSet263, stateCount263, stateRange263, defaultState263, properties263,
} from '../app/js/world/blocks263.js';

const root = new URL('../', import.meta.url).pathname;
const data = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
const states = JSON.parse(fs.readFileSync(root + 'app/data/mc263-states.json', 'utf8'));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

initBlocks263(data);
check('block count', data.blocks.length === 1286, String(data.blocks.length));
check('state count', stateCount263() === 35723, String(stateCount263()));

const A = new Map(states.blocks.map((b) => [b[0], b]));
for (const b of data.blocks) {
  const a = A.get(b.name);
  check('known in state table ' + b.name, !!a);
  if (!a) continue;
  check('range start ' + b.name, b.minStateId === a[3], `${b.minStateId} != ${a[3]}`);
  check('range count ' + b.name, b.maxStateId - b.minStateId + 1 === a[4], String(a[4]));
  check('default ' + b.name, b.defaultState === a[3] + a[2], `${b.defaultState} != ${a[3] + a[2]}`);
  check('block lookup ' + b.name, getBlock263(b.id) === b);
  check('name lookup ' + b.name, getBlock263ByName(b.name) === b);
  check('state range helper ' + b.name, stateRange263(b.name).start === b.minStateId);
  check('default helper ' + b.name, defaultState263(b.name) === b.defaultState);
  // Property names/order must agree with the state table's family schema.
  const fam = states.families[a[1]] || [];
  const props = properties263(b.name) || [];
  check('property count ' + b.name, props.length === fam.length, `${props.length} != ${fam.length}`);
  for (let i = 0; i < Math.min(props.length, fam.length); i++) {
    check('property name ' + b.name + ' ' + i, props[i].name === fam[i][0], `${props[i].name} != ${fam[i][0]}`);
    if (props[i].values) {
      check('property values ' + b.name + ' ' + i, JSON.stringify(props[i].values) === JSON.stringify(fam[i][1]), `${props[i].values} != ${fam[i][1]}`);
    }
  }
}

// Every global state belongs to exactly its declared block, and no gaps.
let owned = 0;
for (let s = 0; s < 35723; s++) {
  const b = blockForState(s);
  if (!b) { check('state owned ' + s, false); break; }
  if (s < b.minStateId || s > b.maxStateId) { check('state range ' + s, false); break; }
  if (blockIdForState(s) !== b.id) { check('state id ' + s, false); break; }
  owned++;
}
check('all states owned', owned === 35723, String(owned));

// Air is exactly air/cave_air/void_air.
let air = 0;
for (let s = 0; s < 35723; s++) if (isAir263(s)) air++;
check('air states', air === 3, String(air));
check('air set size', airStateSet263().size === 3, String(airStateSet263().size));
check('stone not air', !isAir263(1));
check('cave air', isAir263(getBlock263ByName('cave_air').minStateId));

// Known native values.
const stone = getBlock263ByName('stone');
check('stone hardness', stone.hardness === 1.5, String(stone.hardness));
check('stone filter', stone.filterLight === 15, String(stone.filterLight));
check('stone bounding', stone.boundingBox === 'block');
check('obsidian hardness', getBlock263ByName('obsidian').hardness === 50);
check('bedrock hardness', getBlock263ByName('bedrock').hardness === -1);
check('water hardness', getBlock263ByName('water').hardness === 100);
check('water filter', getBlock263ByName('water').filterLight === 1);
check('water bounding', getBlock263ByName('water').boundingBox === 'empty');
check('air bounding', getBlock263ByName('air').boundingBox === 'empty');
check('oak stairs range', stateRange263('oak_stairs').start === 5463 && stateRange263('oak_stairs').count === 80);
check('grass default', defaultState263('grass_block') === 9);
check('unknown block', getBlock263ByName('not_a_block_263') === null);

console.log(`blocks263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
