// Native 26.3 ItemStack tests.
// Run: node tests/test-item-stack263.mjs
import fs from 'node:fs';
import { initItems263, items263 } from '../app/js/world/items263.js';
import { initItemDefaults263, itemDefaults263, itemDefaultMaxStack263 } from '../app/js/world/itemDefaults263.js';
import { ItemStack263, createItemStack263 } from '../app/js/world/itemStack263.js';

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
function throws(fn) { try { fn(); return false; } catch { return true; } }

check('all defaults construct', itemDefaults263.every((d) => new ItemStack263(d.name).name === d.name));
let unstackable = 0;
for (const d of itemDefaults263) {
  const st = new ItemStack263(d.name, 1);
  check('max stack ' + d.name, st.maxStack === itemDefaultMaxStack263(d.name), `${st.maxStack} != ${itemDefaultMaxStack263(d.name)}`);
  if (st.maxStack === 1) unstackable++;
}
check('unstackable count', unstackable === 248, String(unstackable));

// Known components.
const sword = new ItemStack263('diamond_sword');
check('sword count', sword.count === 1);
check('sword max', sword.maxStack === 1);
check('sword damage', sword.damage === 0 && sword.maxDamage === 1561);
sword.setDamage(100);
check('sword set damage', sword.damage === 100);
sword.setDamage(99999);
check('sword clamp damage', sword.damage === 1561);
check('sword attributes', sword.getComponent('attribute_modifiers').modifiers.length === 2);

const apple = new ItemStack263('apple', 100);
check('apple clamp stack', apple.count === 64);
check('apple food', apple.getComponent('food').nutrition === 4);
apple.setComponent('food', { nutrition: 8, saturation: 4, canAlwaysEat: true });
check('apple patch', apple.getComponent('food').nutrition === 8);
apple.removeComponent('food');
check('apple default restored', apple.getComponent('food').nutrition === 4);

const bucket = new ItemStack263('water_bucket', 5);
check('bucket clamp', bucket.count === 1);
check('bucket max', bucket.maxStack === 1);

// Copy independence, split, grow, matches.
const base = createItemStack263('stone', 10, { custom_name: 'X' });
const copy = base.copy();
copy.setCount(3);
copy.setComponent('custom_name', 'Y');
check('copy count independent', base.count === 10 && copy.count === 3);
check('copy component independent', base.getComponent('custom_name') === 'X' && copy.getComponent('custom_name') === 'Y');
check('copy does not match after change', !base.matches(copy));
check('matches identical', base.matches(base.copy()));
const part = base.split(4);
check('split counts', base.count === 6 && part.count === 4);
check('split component', part.getComponent('custom_name') === 'X' && part.matches(base));
base.grow(100);
check('grow clamp', base.count === 64);
base.setCount(0);
check('empty count', base.isEmpty && base.count === 0);

// Empty and validation.
check('air empty', new ItemStack263('air', 1).isEmpty);
check('static empty', ItemStack263.empty().isEmpty && ItemStack263.empty().count === 0);
check('stone not empty', !new ItemStack263('stone', 1).isEmpty);
check('invalid item throws', throws(() => new ItemStack263('not_an_item_263')));
check('invalid id throws', throws(() => new ItemStack263(99999)));
check('bad count', new ItemStack263('stone', -5).count === 0);
check('to string', new ItemStack263('stone', 2).toString().includes('2x stone'));

console.log(`item-stack263: ${passed} passed, ${failed} failed (${unstackable} unstackable)`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
