// 26.3 item data components for the live inventory.
// Run: node tests/test-inventory263.mjs
import fs from 'node:fs';
import {
  initInventory263, item263Identity, item263Components, toStack263, fromStack263,
  inventoryTo263, normalizeItemStack263, itemStack263Valid,
} from '../app/js/world/inventory263.js';
import { getItem263ByName } from '../app/js/world/items263.js';
import { initIds263 } from '../app/js/world/ids263.js';

const root = new URL('../', import.meta.url).pathname;
const read = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const items263 = read('app/data/mc263-items.json');
const defaults = read('app/data/mc263-item-defaults.json');
const legacyItems = read('app/data/items.json');
const blocks263 = read('app/data/mc263-blocks.json');
const blocks18 = read('app/data/blocks.json');
const entities263 = read('app/data/mc263-entities.json');

// The ids263 module may take its data tables directly or read initialised
// registries. Try the data form first, then the no-argument form.
initInventory263({ items: items263, defaults, legacyItems });
try {
  initIds263({
    blocks263, blocks: blocks263, blocks18, entities263,
    items263, items: items263, legacyItems, items18: legacyItems,
  });
} catch {}
try {
  // Make sure the legacy tables are present for the 26.3 item mapping.
  if (item263Identity(1, 0).name !== 'minecraft:stone') {
    initIds263({ blocks263, blocks18, items263, items18: legacyItems, entities263 });
  }
} catch {}

let pass = 0, fail = 0;
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('ok   ' + name); }
  else { fail++; console.error('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
const expectName = (id, damage, name) => {
  const ident = item263Identity(id, damage);
  ok(`${id}:${damage} maps to ${name}`, ident.name === name, JSON.stringify(ident));
};

expectName(1, 0, 'minecraft:stone');
expectName(3, 0, 'minecraft:dirt');
expectName(42, 0, 'minecraft:iron_block');
expectName(5, 0, 'minecraft:oak_planks');
expectName(35, 14, 'minecraft:red_wool');
expectName(276, 0, 'minecraft:diamond_sword');
expectName(260, 0, 'minecraft:apple');
expectName(373, 0, 'minecraft:potion');
expectName(439, 0, 'minecraft:spectral_arrow');
expectName(440, 0, 'minecraft:tipped_arrow');

// Stone stack: native id, name, defaults and components.
{
  const s = toStack263({ id: 1, count: 12, damage: 0, nbt: null });
  const def = getItem263ByName('stone');
  ok('stone stack created', !!s);
  ok('stone native item id', s && s.itemId === def.id, JSON.stringify(s));
  ok('stone native name', s && s.name === 'minecraft:stone' && s.bareName === 'stone');
  ok('stone count and max stack', s && s.count === 12 && s.maxStack === 64);
  ok('stone components carry defaults', s && Array.isArray(s.components.enchantments) && s.components.max_stack_size === 64);
  ok('stone legacy fields retained', s && s.legacyId === 1 && s.legacyDamage === 0);
  const back = fromStack263(s);
  ok('stone round trip', back && back.id === 1 && back.count === 12 && back.damage === 0 && back.nbt === null, JSON.stringify(back));
}

// Wool colour from damage metadata.
{
  const s = toStack263({ id: 35, count: 3, damage: 14, nbt: null });
  ok('red wool maps to native item', s && s.name === 'minecraft:red_wool' && s.itemId === getItem263ByName('red_wool').id);
  const back = fromStack263(s);
  ok('red wool round trip keeps metadata', back && back.id === 35 && back.damage === 14 && back.count === 3, JSON.stringify(back));
}

// Diamond sword: unstackable, max_damage 1561, damage component.
{
  const s = toStack263({ id: 276, count: 5, damage: 100, nbt: { ench: [{ id: 16, lvl: 5 }] } });
  ok('diamond sword stack created', !!s);
  ok('diamond sword max stack 1 clamps count', s && s.count === 1 && s.maxStack === 1);
  ok('diamond sword max damage 1561', s && s.maxDamage === 1561);
  ok('legacy damage becomes the damage component', s && s.damage === 100 && s.components.damage === 100);
  ok('nbt is preserved beside components', s && s.nbt && s.nbt.ench && s.nbt.ench[0].id === 16);
  const comps = item263Components('diamond_sword', { damage: 7 });
  ok('item263Components merges patch over defaults', comps && comps.damage === 7 && comps.max_damage === 1561 && comps.max_stack_size === 1);
  ok('item263Components strips the namespace', item263Components('minecraft:apple')?.food?.nutrition === 4);
  ok('item263Components unknown item is null', item263Components('not_an_item_263') === null);
  const back = fromStack263(s);
  ok('diamond sword round trip', back && back.id === 276 && back.count === 1 && back.damage === 100 && back.nbt.ench[0].lvl === 5, JSON.stringify(back));
}

// Apple food components.
{
  const s = toStack263({ id: 260, count: 64, damage: 0, nbt: null });
  ok('apple food components', s && s.components.food && s.components.food.nutrition === 4 && Math.abs(s.components.food.saturation - 2.4) < 1e-6);
  ok('apple max stack 64', s && s.maxStack === 64);
  const back = fromStack263(s);
  ok('apple round trip', back && back.id === 260 && back.count === 64 && back.damage === 0);
}

// Potion and tipped arrow keep their 26.3 names.
{
  const p = toStack263({ id: 373, count: 1, damage: 0, nbt: { Potion: 'minecraft:healing' } });
  ok('potion maps to minecraft:potion', p && p.name === 'minecraft:potion' && p.nbt.Potion === 'minecraft:healing');
  const t = toStack263({ id: 440, count: 8, damage: 16420, nbt: null });
  ok('tipped arrow maps to minecraft:tipped_arrow', t && t.name === 'minecraft:tipped_arrow', JSON.stringify(t && t.name));
  const back = fromStack263(t);
  ok('tipped arrow round trip keeps id and count', back && back.id === 440 && back.count === 8, JSON.stringify(back));
}

// Whole inventory conversion.
{
  const main = new Array(36).fill(null);
  main[0] = { id: 1, count: 64, damage: 0, nbt: null };
  main[9] = { id: 260, count: 5, damage: 0, nbt: null };
  const armor = [{ id: 298, count: 1, damage: 10, nbt: null }, null, null, null];
  const craft = [null, null, null, { id: 5, count: 4, damage: 0, nbt: null }];
  const cursor = { id: 42, count: 2, damage: 0, nbt: null };
  const inv = inventoryTo263(main, armor, craft, cursor);
  ok('inventory main keeps slots', inv.main.length === 36 && inv.main[0]?.name === 'minecraft:stone' && inv.main[9]?.name === 'minecraft:apple' && inv.main[1] === null);
  ok('inventory armor converts', inv.armor[0]?.name === 'minecraft:leather_helmet' && inv.armor[1] === null);
  ok('inventory craft converts', inv.craft[3]?.name === 'minecraft:oak_planks');
  ok('inventory cursor converts', inv.cursor?.name === 'minecraft:iron_block');
}

// normalizeItemStack263 adds canonical fields and leaves legacy fields intact.
{
  const item = { id: 276, count: 1, damage: 3, nbt: null };
  const out = normalizeItemStack263(item);
  ok('normalize returns the same stack', out === item);
  ok('normalize keeps legacy fields', item.id === 276 && item.count === 1 && item.damage === 3 && item.nbt === null);
  ok('normalize adds name263 and id263', item.name263 === 'minecraft:diamond_sword' && item.id263 === getItem263ByName('diamond_sword').id);
  ok('normalize null stays null', normalizeItemStack263(null) === null);
}

// Validity checks against the real 26.3 stack limits.
{
  ok('stone 64 is valid', itemStack263Valid({ id: 1, count: 64, damage: 0 }));
  ok('stone 65 is invalid', !itemStack263Valid({ id: 1, count: 65, damage: 0 }));
  ok('diamond sword 1 is valid', itemStack263Valid({ id: 276, count: 1, damage: 0 }));
  ok('diamond sword 2 is invalid', !itemStack263Valid({ id: 276, count: 2, damage: 0 }));
  ok('zero count is invalid', !itemStack263Valid({ id: 1, count: 0, damage: 0 }));
  ok('unknown item is invalid', !itemStack263Valid({ id: 9999, count: 1, damage: 0 }));
}

// Unknown and empty stacks.
{
  ok('null converts to null', toStack263(null) === null);
  ok('air converts to null', toStack263({ id: 0, count: 1, damage: 0 }) === null);
  ok('unknown legacy id converts to null', toStack263({ id: 9999, count: 1, damage: 0 }) === null);
  const item = normalizeItemStack263({ id: 9999, count: 1, damage: 0, nbt: null });
  ok('unknown normalize sets null canonical fields', item.name263 === null && item.id263 === null && item.id === 9999);
  ok('fromStack263 null is null', fromStack263(null) === null);
}

console.log(`inventory263: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
