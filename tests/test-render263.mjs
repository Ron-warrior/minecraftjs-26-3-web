// Native 26.3 per-state render-property gate over the jar-derived table.
// Run: node tests/test-render263.mjs
import fs from 'node:fs';
import { initBlocks263, getBlock263ByName, defaultState263, blockForState } from '../app/js/world/blocks263.js';
import {
  initRender263, occlusionBoxes263, occludes263, lightOpacity263, emission263,
  renderShape263, isInvisible263, solidRender263, faceMask263, coversFace263,
  isFullCube263, shouldRenderFace263, renderValueCount263, occlusionShapeCount263,
} from '../app/js/world/render263.js';

const root = new URL('../', import.meta.url).pathname;
const statesData = JSON.parse(fs.readFileSync(root + 'app/data/mc263-states.json', 'utf8'));
const blocksData = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
const renderData = JSON.parse(fs.readFileSync(root + 'app/data/mc263-render.json', 'utf8'));
const raw = JSON.parse(fs.readFileSync(root + 'external/remote/MINECRAFT/client/data/blockCollisionShapes.json', 'utf8')).render;

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

initBlocks263(blocksData);
initRender263(renderData);

const state = (name) => defaultState263(name);

check('5,831 value sets', renderValueCount263() === 5831, String(renderValueCount263()));
check('303 occlusion shapes', occlusionShapeCount263() === 303, String(occlusionShapeCount263()));

// Scalars must match the jar report for every state.
let scalarChecked = 0;
for (let s = 0; s < 35723; s++) {
  const v = raw.values[raw.states[s]];
  check(`state ${s} occludes`, occludes263(s) === !!v.occludes);
  check(`state ${s} light`, lightOpacity263(s) === (v.lightBlock | 0));
  check(`state ${s} emission`, emission263(s) === (v.emission | 0));
  check(`state ${s} renderShape`, renderShape263(s) === (v.renderType | 0));
  check(`state ${s} solid`, solidRender263(s) === !!v.solid);
  scalarChecked += 5;
}

// Anchors.
check('air invisible', isInvisible263(state('air')));
check('air no face mask', faceMask263(state('air')) === 0);
check('stone full cube mask', faceMask263(state('stone')) === 63, String(faceMask263(state('stone'))));
check('stone occludes', occludes263(state('stone')));
check('stone light 15', lightOpacity263(state('stone')) === 15);
check('stone no emission', emission263(state('stone')) === 0);
check('stone solid', solidRender263(state('stone')));
check('glass does not occlude', !occludes263(state('glass')));
check('glass no face mask', faceMask263(state('glass')) === 0);
check('glass light 0', lightOpacity263(state('glass')) === 0);
check('glass not solid', !solidRender263(state('glass')));
check('leaves do not occlude', !occludes263(state('oak_leaves')));
check('leaves light 1', lightOpacity263(state('oak_leaves')) === 1);
check('water invisible', isInvisible263(state('water')));
check('water light 1', lightOpacity263(state('water')) === 1);
check('lava emission 15', emission263(state('lava')) === 15);
check('torch emission 14', emission263(state('torch')) === 14);
check('torch does not occlude', !occludes263(state('torch')));
check('chest occludes', occludes263(state('chest')));
check('chest no full face', faceMask263(state('chest')) === 0, String(faceMask263(state('chest'))));
check('chest occlusion box', occlusionBoxes263(state('chest')).length === 1, String(occlusionBoxes263(state('chest')).length));
check('fence no full face', faceMask263(state('oak_fence')) === 0);
check('slab bottom mask down only', faceMask263(state('oak_slab')) === 1, String(faceMask263(state('oak_slab'))));
check('slab bottom culls below', coversFace263(state('oak_slab'), 0));
check('slab bottom does not cull sides', !coversFace263(state('oak_slab'), 2));
check('full cube anchor', isFullCube263(state('stone')));
check('air not full cube', !isFullCube263(state('air')));

// Stone culls a neighbour face in every direction; air never culls.
const stone = state('stone'), air = state('air'), glass = state('glass');
for (let d = 0; d < 6; d++) {
  check(`stone culls dir ${d}`, shouldRenderFace263(air, stone, d) === false);
  check(`air keeps dir ${d}`, shouldRenderFace263(stone, air, d) === true);
}

// Same-state glass faces are skipped; leaves keep theirs.
check('glass same-state culls', shouldRenderFace263(glass, glass, 0) === false);
const leaves = state('oak_leaves');
check('leaves same-state keeps faces', shouldRenderFace263(leaves, leaves, 0) === true);

// Occlusion boxes stay inside the block, and every state has a render shape.
let maxBoxes = 0, invisibleStates = 0, fullStates = 0, partialStates = 0;
for (let s = 0; s < 35723; s++) {
  const boxes = occlusionBoxes263(s);
  maxBoxes = Math.max(maxBoxes, boxes.length);
  for (const b of boxes) {
    if (b.length !== 6) { check('box len ' + s, false); break; }
    // Vanilla occlusion shapes may extend outside the cell (fence/wall arms
    // reach 0.25 into the neighbour); they must stay ordered and within ±0.25.
    if (b[0] < -0.25 || b[1] < -0.25 || b[2] < -0.25 || b[3] > 1.25 || b[4] > 1.25 || b[5] > 1.25 || b[3] < b[0] || b[4] < b[1] || b[5] < b[2]) {
      check('box bounds ' + s, false, JSON.stringify(b)); break;
    }
  }
  if (isInvisible263(s)) invisibleStates++;
  if (faceMask263(s) === 63) fullStates++;
  else if (faceMask263(s) !== 0) partialStates++;
}
check('occlusion boxes bounded', failures.every((f) => !f.startsWith('box ')));
check('some invisible states', invisibleStates >= 30, String(invisibleStates));
check('thousands of full-cube occluders', fullStates > 2500, String(fullStates));
check('partial occluders exist', partialStates > 1000, String(partialStates));
console.log(`occlusion boxes max ${maxBoxes}; states invisible ${invisibleStates}, full ${fullStates}, partial ${partialStates}`);

// Every state's block must be present (guards a stale table).
let missingBlock = 0;
for (let s = 0; s < 35723; s++) if (!blockForState(s)) missingBlock++;
check('every state maps to a block', missingBlock === 0, String(missingBlock));

console.log(`render263: ${passed} passed, ${failed} failed (${scalarChecked} scalar comparisons)`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
