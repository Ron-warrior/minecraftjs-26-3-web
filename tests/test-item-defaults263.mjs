// Native 26.3 item defaults/component tests.
// Run: node tests/test-item-defaults263.mjs
import fs from 'node:fs';
import { initItems263, items263 } from '../app/js/world/items263.js';
import {
  initItemDefaults263, getItemDefaults263, itemDefault263, itemDefaultMaxStack263,
  itemDefaultsCount263, itemComponentNames263, itemAttributeNames263, itemDefaults263,
} from '../app/js/world/itemDefaults263.js';

const root = new URL('../', import.meta.url).pathname;
initItems263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-items.json', 'utf8')));
initItemDefaults263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-item-defaults.json', 'utf8')));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

check('item count', itemDefaultsCount263() === 1658, String(itemDefaultsCount263()));
check('registry order', itemDefaults263.every((it, i) => it.name === items263[i].name && it.name === getItemDefaults263(it.name).name));
check('component keys', itemComponentNames263().length === 69, String(itemComponentNames263().length));
check('attribute names', itemAttributeNames263().length === 40, String(itemAttributeNames263().length));

let maxStack = 0;
for (let i = 0; i < itemDefaults263.length; i++) {
  const it = itemDefaults263[i];
  const d = it.defaults;
  check('has defaults ' + it.name, !!d && typeof d === 'object');
  check('max stack ' + it.name, [1, 16, 64].includes(d.max_stack_size), String(d.max_stack_size));
  check('max stack helper ' + it.name, itemDefaultMaxStack263(it.name) === d.max_stack_size);
  check('item model ' + it.name, typeof d.item_model === 'string', String(d.item_model));
  check('item name ' + it.name, d.item_name && typeof d.item_name === 'object');
  if (d.max_stack_size === 1) maxStack++;
}
check('unstackable items', maxStack > 100, String(maxStack));

// Known component values.
check('diamond sword stack', itemDefaultMaxStack263('diamond_sword') === 1);
check('diamond sword damage', itemDefault263('diamond_sword', 'max_damage') === 1561);
check('diamond sword attributes', itemDefault263('diamond_sword', 'attribute_modifiers').modifiers.length === 2);
check('diamond sword tool rules', itemDefault263('diamond_sword', 'tool').rules.length === 3);
check('apple food', itemDefault263('apple', 'food').nutrition === 4);
check('apple saturation', Math.abs(itemDefault263('apple', 'food').saturation - 2.4) < 1e-6);
check('apple max stack', itemDefaultMaxStack263('apple') === 64);
check('water bucket stack', itemDefaultMaxStack263('water_bucket') === 1);
check('stone model', itemDefault263('stone', 'item_model') === 'minecraft:stone');
check('stone stack', itemDefaultMaxStack263('stone') === 64);
check('air defaults', getItemDefaults263('air') !== null);
check('missing item', getItemDefaults263('not_an_item_263') === null);
check('missing component', itemDefault263('stone', 'not_a_component') === undefined);

console.log(`item-defaults263: ${passed} passed, ${failed} failed (${maxStack} unstackable)`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
