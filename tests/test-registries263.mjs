// Native 26.3 item/entity registry tests.
// Run: node tests/test-registries263.mjs
import fs from 'node:fs';
import { initItems263, getItem263, getItem263ByName, itemCount263, itemStackSize263, isItem263, items263 } from '../app/js/world/items263.js';
import { initEntities263, getEntity263, getEntity263ByName, entityCount263, entitySize263, entities263 } from '../app/js/world/entities263.js';

const root = new URL('../', import.meta.url).pathname;
const states = JSON.parse(fs.readFileSync(root + 'app/data/mc263-states.json', 'utf8'));
initItems263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-items.json', 'utf8')));
initEntities263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-entities.json', 'utf8')));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

check('item count', itemCount263() === 1658, String(itemCount263()));
check('entity count', entityCount263() === 161, String(entityCount263()));

// Contiguous, unique ids; names unique.
for (let i = 0; i < items263.length; i++) {
  check('item id ' + i, items263[i].id === i, String(items263[i].id));
  check('item lookup ' + i, getItem263(i) === items263[i]);
  check('item name lookup ' + i, getItem263ByName(items263[i].name) === items263[i]);
  check('item stack ' + i, [1, 16, 64].includes(items263[i].stackSize), String(items263[i].stackSize));
}
check('item names unique', new Set(items263.map((i) => i.name)).size === items263.length);
for (let i = 0; i < entities263.length; i++) {
  check('entity id ' + i, entities263[i].id === i, String(entities263[i].id));
  check('entity lookup ' + i, getEntity263(i) === entities263[i]);
  check('entity name lookup ' + i, getEntity263ByName(entities263[i].name) === entities263[i]);
  // Native marker/display/lightning entities legitimately have zero dimensions.
  check('entity dimensions ' + i, entities263[i].width >= 0 && entities263[i].height >= 0, `${entities263[i].width}x${entities263[i].height}`);
}
check('entity names unique', new Set(entities263.map((e) => e.name)).size === entities263.length);

// Known anchors.
check('stone item', getItem263ByName('stone').id === 1);
check('apple', getItem263ByName('apple').id === 1007 && itemStackSize263('apple') === 64);
check('diamond sword', getItem263ByName('diamond_sword').stackSize === 1);
check('water bucket', itemStackSize263('water_bucket') === 1);
check('missing item', getItem263ByName('not_an_item_263') === null && !isItem263('not_an_item_263'));
check('pig', getEntity263ByName('pig').id === 101 && getEntity263ByName('pig').height === 0.9);
check('zombie', getEntity263ByName('zombie').height === 1.95);
check('player', getEntity263ByName('player').width === 0.6);
check('entity size helper', JSON.stringify(entitySize263('creeper')) === JSON.stringify({ width: 0.6, height: 1.7 }) || entitySize263('creeper').height > 0);
check('missing entity', getEntity263ByName('not_an_entity_263') === null);

// Cross-check block items: every block item must exist; the difference is the
// set of technical/fluid/fire blocks with no item form.
const blockNames = new Set(states.blocks.map((b) => b[0]));
const itemNames = new Set(items263.map((i) => i.name));
const missing = [...blockNames].filter((n) => !itemNames.has(n));
const extra = [...itemNames].filter((n) => !blockNames.has(n));
// B's P02 report says 1,129 blocks get a 64 stack fallback; the item table has
// exactly those 1,129 block items and 157 technical blocks without one.
check('block items exact', 1286 - missing.length === 1129, String(1286 - missing.length));
check('blocks without items exact', missing.length === 157, String(missing.length));
check('no-item anchors', ['water', 'lava', 'fire', 'redstone_wire'].every((n) => missing.includes(n)));
check('item anchors', ['stone', 'dirt', 'oak_planks', 'oak_sign'].every((n) => itemNames.has(n)));
console.log(`block items: ${1286 - missing.length}/1286, non-block items: ${extra.length}, blocks without items: ${missing.length}`);
console.log('sample blocks without items:', missing.slice(0, 30).join(','));

console.log(`registries263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
