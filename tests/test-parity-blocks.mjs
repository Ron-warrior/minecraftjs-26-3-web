// Block shape parity: bed boxes, turtle egg boxes and native model offsets.
// Numbers come from the friend's measured parity docs (see
// docs/vanilla-gaps-26.3.md) and from the 26.3 jar shape table.
// Run: node tests/test-parity-blocks.mjs
import fs from 'node:fs';
import {
  initBlocks, blocksByName, blocks, staticCollisionBoxes, jarSelectionBox, nativeModelOffset,
} from '../app/js/world/blocks.js';

const root = new URL('../', import.meta.url).pathname;
const blockJson = JSON.parse(fs.readFileSync(root + 'app/data/blocks.json', 'utf8'));
const shapesJson = JSON.parse(fs.readFileSync(root + 'app/data/blockCollisionShapes.json', 'utf8'));
const egg263 = JSON.parse(fs.readFileSync(root + 'app/data/mc263-shapes.json', 'utf8'));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

initBlocks(blockJson, shapesJson);

// ---- beds -------------------------------------------------------------
// "Beds use the jar's full 1 x 9/16 x 1 selection box, independently of model
// bounds or the visible legs." (docs/bed-selection-fixes-2026-10-24.md)
const BED_BOX = [[0, 0, 0, 1, 0.5625, 1]];
// 1.8 aliases: bed + 16 colours = 17; 26.3 adds straw_bed (18 total).
const bedNames = Object.keys(blocksByName).filter((n) => n === 'bed' || n.endsWith('_bed'));
check('bed family present', bedNames.length === 18, String(bedNames.length));

const STRAW_BED_BOX = [[0, 0, 0, 1, 0.25, 1]];
for (const name of bedNames) {
  const def = blocksByName[name];
  const expected = name === 'straw_bed' ? STRAW_BED_BOX : BED_BOX;
  check(name + ' is not opaque', def.opaque === false);
  check(name + ' light opacity 0', def.filterLight === 0, String(def.filterLight));
  for (const meta of [0, 1, 7, 8, 11, 15]) {
    check(name + ' collision meta ' + meta + ' is 1 x 9/16 x 1',
      same(staticCollisionBoxes(def.id, meta), expected), JSON.stringify(staticCollisionBoxes(def.id, meta)));
    check(name + ' selection meta ' + meta + ' is 1 x 9/16 x 1',
      same(jarSelectionBox((def.id << 4) | meta), expected[0]), JSON.stringify(jarSelectionBox((def.id << 4) | meta)));
  }
}

// Both halves and both facing pairs share one box, so the box is deduplicated.
const bedSel = new Set();
for (const name of bedNames) for (let m = 0; m < 16; m++) bedSel.add(JSON.stringify(jarSelectionBox((blocksByName[name].id << 4) | m)));
check('every bed state shares one box', bedSel.size === 2, JSON.stringify([...bedSel]));

// ---- turtle egg -------------------------------------------------------
// "Turtle eggs are not opaque and have light opacity 0" and the collision
// shape is 7/16 high (docs/egg-lighting-labels-2026-10-25.md).
const egg = blocksByName.turtle_egg;
check('turtle egg present', !!egg);
check('turtle egg is not opaque', egg && egg.opaque === false);
check('turtle egg light opacity 0', egg && egg.filterLight === 0, String(egg && egg.filterLight));

const eggBoxes263 = new Set();
{
  const entry = egg263.blocks.turtle_egg;
  for (const id of (Array.isArray(entry) ? entry : [entry])) eggBoxes263.add(JSON.stringify(egg263.shapes[id]));
}
const ONE = [[0.1875, 0, 0.1875, 0.75, 0.4375, 0.75]];
const MANY = [[0.0625, 0, 0.0625, 0.9375, 0.4375, 0.9375]];
check('doc boxes exist in the 26.3 shape table', eggBoxes263.has(JSON.stringify(ONE)) && eggBoxes263.has(JSON.stringify(MANY)));

check('one egg collision', same(staticCollisionBoxes(egg.id, 0), ONE), JSON.stringify(staticCollisionBoxes(egg.id, 0)));
check('one egg selection', same(jarSelectionBox(egg.id << 4), ONE[0]), JSON.stringify(jarSelectionBox(egg.id << 4)));
for (const meta of [1, 2, 3]) {
  check('several eggs collision meta ' + meta, same(staticCollisionBoxes(egg.id, meta), MANY), JSON.stringify(staticCollisionBoxes(egg.id, meta)));
  check('several eggs selection meta ' + meta, same(jarSelectionBox((egg.id << 4) | meta), MANY[0]));
}
for (const m of [0, 1, 2, 3]) {
  const box = staticCollisionBoxes(egg.id, m)[0];
  check('egg collision height is 7/16 (meta ' + m + ')', box && box[4] === 0.4375, String(box && box[4]));
}

// ---- native model offsets --------------------------------------------
// "1.8.9's position seed includes Y"; horizontal clamp 0.25, vertical range
// 0.2 for XYZ plants; mushrooms get no offset; plant shapes stay still.
// (docs/block-offset-parity.md)
const off = shapesJson.modelOffsets;
check('offset data is 1.8.9', off.source.version === '1.8.9', off.source.version);
check('offset data records the client jar', off.source.clientJarSha1 === '3870888a6c3d349d3771a3e9d16c9bf5e076b908', off.source.clientJarSha1);
check('offset seed includes Y', off.source.seedY === true);

const offNames = Object.keys(off.blocks).sort();
check('four offset blocks in 1.8.9', offNames.length === 4, offNames.join(','));
check('offset block list', same(offNames, ['double_plant', 'red_flower', 'tallgrass', 'yellow_flower']), offNames.join(','));
check('tallgrass is an XYZ offset', off.blocks.tallgrass.type === 2, String(off.blocks.tallgrass.type));
check('flowers are XZ offsets', off.blocks.yellow_flower.type === 1 && off.blocks.red_flower.type === 1);
check('horizontal clamp is 0.25', offNames.every((n) => off.blocks[n].horizontal === 0.25));
check('vertical range is 0.2', offNames.every((n) => off.blocks[n].vertical === 0.2));
check('offset shapes are stationary in this version',
  offNames.every((n) => off.blocks[n].selection === false && off.blocks[n].collision === false));

let yMatters = false, xzMatters = false;
for (const [x, z] of [[5, 7], [-3, 2], [0, 0], [123, -77]]) {
  const base = nativeModelOffset('tallgrass', x, 64, z);
  for (let dy = 1; dy <= 8; dy++) {
    if (!same(nativeModelOffset('tallgrass', x, 64 + dy, z), base)) yMatters = true;
  }
  if (Math.abs(base[0]) > 1e-6 || Math.abs(base[2]) > 1e-6) xzMatters = true;
}
check('Y changes the 1.8.9 plant offset', yMatters);
check('X/Z change the plant offset', xzMatters);

for (const name of ['tallgrass', 'double_plant', 'yellow_flower', 'red_flower']) {
  let sawY = false, maxX = 0, maxY = 0;
  for (let x = -20; x <= 20; x += 3) for (let z = -20; z <= 20; z += 3) {
    const o = nativeModelOffset(name, x, 70, z);
    maxX = Math.max(maxX, Math.abs(o[0]), Math.abs(o[2]));
    maxY = Math.max(maxY, Math.abs(o[1]));
    if (o[1] !== 0) sawY = true;
  }
  check(name + ' horizontal offset stays inside 0.25', maxX <= 0.25 + 1e-9, String(maxX));
  check(name + ' vertical offset stays inside 0.2', maxY <= 0.2 + 1e-9, String(maxY));
  check(name + ' vertical offset only for XYZ plants', (off.blocks[name].type === 2) === sawY);
}

// "removes the incorrect offset from mushrooms"
for (const name of ['brown_mushroom', 'red_mushroom', 'deadbush']) {
  check(name + ' has no offset policy', !off.blocks[name]);
  check(name + ' offset is zero', same(nativeModelOffset(name, 7, 64, -9), [0, 0, 0]), JSON.stringify(nativeModelOffset(name, 7, 64, -9)));
}

// The model moves, the plant selection shape does not (empty here, so none).
for (const name of ['tallgrass', 'double_plant']) {
  const def = blocksByName[name];
  check(name + ' model offset is non-zero somewhere',
    [-20, -7, 0, 5, 19].some((x) => nativeModelOffset(name, x, 70, x * 2 + 1).some((v) => v !== 0)));
  check(name + ' selection shape does not follow the offset',
    jarSelectionBox((def.id << 4) | 0, 5, 70, 7) === undefined || same(jarSelectionBox((def.id << 4) | 0, 5, 70, 7), jarSelectionBox((def.id << 4) | 0, 5, 71, 7)));
}

console.log(failed ? 'FAILURES:' : 'all shape parity checks passed');
for (const f of failures) console.log('  - ' + f);
console.log(`${passed + failed} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
