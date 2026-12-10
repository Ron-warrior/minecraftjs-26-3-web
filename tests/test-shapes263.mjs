// Native 26.3 shape table tests.
// Run: node tests/test-shapes263.mjs
import fs from 'node:fs';
import { initShapes263, collisionBoxes263, selectionBoxes263, modelOffset263, hasShapes263, shapeCount263 } from '../app/js/world/shapes263.js';
import { initBlocks263, getBlock263ByName, stateRange263 } from '../app/js/world/blocks263.js';

const root = new URL('../', import.meta.url).pathname;
const data = JSON.parse(fs.readFileSync(root + 'app/data/mc263-shapes.json', 'utf8'));
const blocksData = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
initShapes263(data);
initBlocks263(blocksData);

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

check('shape count', shapeCount263() === 338, String(shapeCount263()));
check('block shape entries', Object.keys(data.blocks).length === 1286);
check('selection states', data.selection.states.length === 35723);
check('selection boxes', Array.isArray(data.selection.boxes));
check('model offset source', data.modelOffsets.source.blockCount === 1286);

// Every block in the block registry has a shape entry; every referenced shape
// exists; every per-state collision array has exactly the block's state count.
const blockNames = new Set(blocksData.blocks.map((b) => b.name));
for (const name of blockNames) {
  check('shape entry ' + name, hasShapes263(name));
  const raw = data.blocks[name];
  const b = getBlock263ByName(name);
  const count = b.maxStateId - b.minStateId + 1;
  if (Array.isArray(raw)) {
    check('shape array ' + name, raw.length === count, `${raw.length} != ${count}`);
    for (const sid of raw) {
      if (sid !== null && sid !== undefined) check('shape id ' + name + ' ' + sid, !!data.shapes[sid], 'missing');
    }
  } else {
    check('single shape id ' + name, !!data.shapes[raw], String(raw));
  }
}

// Every state resolves a selection entry (undefined or null/boxes), and every
// non-null index is inside selection.boxes.
let selectionNull = 0, selectionBoxes = 0;
for (let s = 0; s < 35723; s++) {
  const idx = data.selection.states[s];
  const boxes = selectionBoxes263(s);
  if (idx === undefined) { check('selection defined ' + s, false); break; }
  // 0 and null both mean "no selectable volume" (selection.boxes[0] is null).
  if (idx === null || idx === 0) { selectionNull++; check('selection null ' + s, boxes === null); }
  else {
    selectionBoxes++;
    check('selection boxes ' + s, Array.isArray(boxes), String(boxes));
    if (idx >= data.selection.boxes.length) check('selection index ' + s, false, String(idx));
  }
}
check('selection covers all states', selectionNull + selectionBoxes === 35723, `${selectionNull}+${selectionBoxes}`);

// Known native shapes.
check('stone collision', JSON.stringify(collisionBoxes263('stone')) === JSON.stringify([[0, 0, 0, 1, 1, 1]]));
check('air collision', JSON.stringify(collisionBoxes263('air')) === JSON.stringify([]));
check('water collision', JSON.stringify(collisionBoxes263('water')) === JSON.stringify([]));
check('stone selection', JSON.stringify(selectionBoxes263(getBlock263ByName('stone').minStateId)) === JSON.stringify([0, 0, 0, 1, 1, 1]));
check('air selection', selectionBoxes263(0) === null);
check('oak stairs states', Array.isArray(data.blocks.oak_stairs) && data.blocks.oak_stairs.length === 80);
check('slab collision', JSON.stringify(collisionBoxes263('oak_slab', getBlock263ByName('oak_slab').defaultState - getBlock263ByName('oak_slab').minStateId)) === JSON.stringify([[0, 0, 0, 1, 0.5, 1]]));
check('fence collision has boxes', collisionBoxes263('oak_fence').length >= 1);
check('short grass offset', modelOffset263('short_grass') && modelOffset263('short_grass').type === 2);
check('missing shape', collisionBoxes263('not_a_block_263') === null);

console.log(`shapes263: ${passed} passed, ${failed} failed (${selectionBoxes} selectable states, ${selectionNull} empty)`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
