// Held-item component data: the item UI reads 26.3 `minecraft:` components
// when the stack is a 26.3 stack, and falls back to damage/NBT for 1.8 stacks.
//
// His rule (item-component-ui-1.20.6.md): item UI reads `minecraft:` components.
// Run: node tests/test-item-components-ui.mjs
import fs from 'node:fs';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { ItemStack263 } from '../app/js/world/itemStack263.js';
import { Items, componentText } from '../app/js/game/items.js';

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

// A small 1.8 item table for the fallback path.
const defs = [
  { id: 276, name: 'diamond_sword', displayName: 'Diamond Sword', stackSize: 1, maxDurability: 1561 },
  { id: 1, name: 'stone', displayName: 'Stone', stackSize: 64, maxDurability: 0 },
];
const lang = { 'item.diamond_sword': 'Diamond Sword', 'item.stone': 'Stone' };
const assets = {
  lang,
  translate: (k, a = []) => (lang[k] !== undefined ? lang[k] : k) + (a && a.length ? ' ' + a.join(' ') : ''),
  itemsById: new Map(defs.map((d) => [d.id, d])),
  itemsByName: new Map(defs.map((d) => [d.name, d])),
  data: { materials: {}, foods: [] },
};
const items = new Items(assets);

// ---- 1. text components ----------------------------------------------------
check('a plain string', componentText('Bob') === 'Bob');
check('{text}', componentText({ text: 'Bob' }) === 'Bob');
check('{translate}', componentText({ translate: 'item.minecraft.stone' }) === 'item.minecraft.stone');
check('{extra}', componentText({ text: 'A', extra: ['B', { text: 'C' }] }) === 'ABC');
check('a list joins', componentText(['A', 'B']) === 'AB');
check('null has no text', componentText(null) === null);

// ---- 2. a 26.3 stack reads its components ---------------------------------
{
  const sword = new ItemStack263('diamond_sword');
  console.log('  diamond_sword defaults: max_damage ' + sword.getComponent('max_damage') + ' damage ' + sword.getComponent('damage'));
  check('a 26.3 stack reports max_damage from the components', items.maxDamageOf(sword) === 1561, String(items.maxDamageOf(sword)));
  check('a fresh 26.3 stack has no damage', items.damageOf(sword) === 0, String(items.damageOf(sword)));
  sword.setDamage(100);
  check('a patched damage component is read', items.damageOf(sword) === 100, String(items.damageOf(sword)));
  check('the stack is damageable from max_damage', items.isDamageable(sword) === true);

  const lines = items.tooltip(sword, true);
  const dur = lines.find((l) => l.startsWith('Durability:'));
  console.log('  advanced tooltip: ' + JSON.stringify(lines.slice(0, 3)) + ' dur=' + dur);
  check('the durability row reads component damage', dur === 'Durability: 1461 / 1561', String(dur));
  check('the name falls back to the 1.8 name of the same item', lines[0].startsWith('§bDiamond Sword') || lines[0].startsWith('Diamond Sword'), lines[0]);
}

// ---- 3. custom_name and lore components -----------------------------------
{
  const sword = new ItemStack263('diamond_sword', 1, {
    custom_name: { text: 'Oathkeeper' },
    lore: [{ text: 'Bound to the sea' }, { text: 'Second line' }],
  });
  const lines = items.tooltip(sword, true);
  console.log('  custom tooltip: ' + JSON.stringify(lines.slice(0, 4)));
  check('the name is the custom_name component', lines[0].startsWith('§oOathkeeper'), lines[0]);
  check('the first lore component is a lore line', lines.includes('§5§oBound to the sea'));
  check('the second lore component is a lore line', lines.includes('§5§oSecond line'));
  check('displayName reads custom_name', items.displayName(sword) === 'Oathkeeper');
}

// ---- 4. a literal item_name component -------------------------------------
{
  const stone = new ItemStack263('stone', 1, { item_name: 'Cobble Pile' });
  check('a literal item_name is read', items.displayName(stone) === 'Cobble Pile', items.displayName(stone));
  const stone2 = new ItemStack263('stone', 1, { item_name: { text: 'Flat Stone' } });
  check('a text item_name is read', items.displayName(stone2) === 'Flat Stone', items.displayName(stone2));
  const stone3 = new ItemStack263('stone', 1);
  check('a translate item_name falls back to the 1.8 name', items.displayName(stone3) === 'Stone', items.displayName(stone3));
}

// ---- 5. an old 1.8 stack still reads damage + NBT -------------------------
{
  // the simplified tag the game keeps on a loaded stack (Items.nbt reads _simple)
  const old = { id: 276, damage: 5, count: 1, nbt: { display: {} }, _simple: { display: { Name: '§6Old Blade', Lore: ['kept'] } } };
  check('1.8 max durability is unchanged', items.maxDamageOf(old) === 1561, String(items.maxDamageOf(old)));
  check('1.8 damage is unchanged', items.damageOf(old) === 5, String(items.damageOf(old)));
  const lines = items.tooltip(old, true);
  check('1.8 custom name still shows', lines[0].startsWith('§o§6Old Blade'), lines[0]);
  check('1.8 lore still shows', lines.includes('§5§okept'), JSON.stringify(lines));
  check('1.8 durability row still reads nbt damage', lines.includes('Durability: 1556 / 1561'), JSON.stringify(lines.slice(-3)));
  check('1.8 displayName is unchanged', items.displayName(old) === '§6Old Blade', items.displayName(old));
}

// ---- 6. no component patch: defaults, and no damage row -------------------
{
  const sword = new ItemStack263('diamond_sword');
  const lines = items.tooltip(sword, true);
  check('no damage means no durability row', !lines.some((l) => l.startsWith('Durability:')), JSON.stringify(lines));
  check('the advanced id row still uses the 1.8 id when there is one', items.tooltip({ id: 276, damage: 3, count: 1 }, true)[0].includes('(#0276/3)'), items.tooltip({ id: 276, damage: 3, count: 1 }, true)[0]);
}

console.log(`item-components-ui: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
