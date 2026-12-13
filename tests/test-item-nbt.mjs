// Item NBT: every item field survives a save (NBT bytes) and a reload.
// Run: node tests/test-item-nbt.mjs
import {
  Byte, Int, ListTag, TAG, writeNbt, readNbt, plain,
} from '../app/js/world/nbt.js';
import {
  itemToNbt, itemFromNbt, stackToNbt, stackFromNbt, canonItemNbt,
} from '../app/js/world/itemnbt.js';

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };
const eq = (a, b, m) => ok(a === b, m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')');
const deep = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeys(v[k]);
    return out;
  }
  return v;
}

// A small registry slice: numeric engine ids <-> vanilla names.
const NAMES = {
  5: 'minecraft:oak_planks', 17: 'minecraft:oak_log', 264: 'minecraft:diamond',
  267: 'minecraft:iron_sword', 276: 'minecraft:diamond_sword',
  298: 'minecraft:leather_helmet', 351: 'minecraft:dye', 373: 'minecraft:potion',
  387: 'minecraft:written_book', 401: 'minecraft:firework_rocket',
  403: 'minecraft:enchanted_book', 425: 'minecraft:banner', 219: 'minecraft:shulker_box',
  340: 'minecraft:copper_ore',
};
const IDS = Object.fromEntries(Object.entries(NAMES).map(([k, v]) => [v, Number(k)]));
const opts = { nameForId: (id) => NAMES[id] || null, idForName: (n) => (IDS[String(n).replace(/^minecraft:minecraft:/, 'minecraft:')] ?? null) };

// Write, read the NBT bytes back, convert to an item.
const roundTrip = (item) => {
  const nbt = itemToNbt(item, opts);
  const bytes = writeNbt('', { Items: new ListTag(TAG.COMPOUND, [nbt]) });
  const back = readNbt(bytes);
  const list = plain(back.value).Items;
  return { nbt, list, item: itemFromNbt(list[0], opts) };
};
const same = (a, b) => deep(a, b);

// ---- 1. enchantments, custom name, lore, damage, unbreakable -------------
{
  const sword = {
    id: 276, count: 1, damage: 12,
    nbt: {
      Damage: 12, Unbreakable: 1, HideFlags: 3,
      ench: [{ id: 16, lvl: 5 }, { id: 34, lvl: 3 }],
      display: { Name: '{"text":"Doom"}', Lore: ['{"text":"one"}', '{"text":"two"}'], color: 255 },
    },
  };
  const { nbt, item } = roundTrip(sword);
  ok(!!nbt.tag && !!nbt.tag.ench && nbt.tag.ench.length === 2, 'old code would drop enchants: tag.ench is written');
  ok(!!nbt.tag.Enchantments && nbt.tag.Enchantments[0].lvl.value === 5, 'modern Enchantments list is written too');
  ok(nbt.tag.display.Name === '{"text":"Doom"}', 'custom name is written');
  ok(nbt.tag.display.Lore.length === 2, 'lore is written');
  ok(nbt.tag.Unbreakable.value === 1 && nbt.tag.HideFlags.value === 3, 'Unbreakable and HideFlags are written');
  ok(!!item && item.id === 276, 'sword id survives');
  eq(item.count, 1, 'count survives');
  eq(item.damage, 12, 'damage survives');
  ok(same(item.nbt, canonItemNbt(sword.nbt)), 'whole tag is identical after the byte round trip');
}

// ---- 2. potion with custom effects ---------------------------------------
{
  const potion = {
    id: 373, count: 1, damage: 0,
    nbt: {
      Potion: 'minecraft:strong_healing',
      CustomPotionEffects: [
        { Id: 1, Amplifier: 2, Duration: 600, ShowParticles: 1 },
        { Id: 10, Amplifier: 0, Duration: 200, ShowParticles: 0 },
      ],
    },
  };
  const { nbt, item } = roundTrip(potion);
  eq(nbt.tag.Potion, 'minecraft:strong_healing', 'potion type is written');
  ok(Array.isArray(nbt.tag.CustomPotionEffects) && nbt.tag.CustomPotionEffects.length === 2, 'two custom effects written');
  eq(nbt.tag.CustomPotionEffects[1].ShowParticles.value, 0, 'effect particles flag is written');
  ok(same(item.nbt, canonItemNbt(potion.nbt)), 'custom effects come back identical');
}

// ---- 3. written book ------------------------------------------------------
{
  const book = {
    id: 387, count: 1, damage: 0,
    nbt: { title: 'Notes', author: 'Steve', pages: ['{"text":"page one"}', '{"text":"page two"}'], generation: 0 },
  };
  const { nbt, item } = roundTrip(book);
  eq(nbt.tag.title, 'Notes', 'book title is written');
  eq(nbt.tag.author, 'Steve', 'book author is written');
  eq(nbt.tag.pages.length, 2, 'book pages are written');
  ok(!!nbt.tag.generation, 'an unknown field (generation) still rides through');
  ok(same(item.nbt, canonItemNbt(book.nbt)), 'book comes back identical');
}

// ---- 4. banner item with patterns ---------------------------------------
{
  const banner = {
    id: 425, count: 1, damage: 0,
    nbt: { BlockEntityTag: { Patterns: [{ Pattern: 'cre', Color: 14 }, { Pattern: 'bs', Color: 1 }] } },
  };
  const { nbt, item } = roundTrip(banner);
  ok(Array.isArray(nbt.tag.BlockEntityTag.Patterns) && nbt.tag.BlockEntityTag.Patterns.length === 2, 'banner patterns are written');
  eq(nbt.tag.BlockEntityTag.id, 'minecraft:shulker_box', 'BlockEntityTag carries an id for a vanilla reader');
  ok(same(item.nbt, canonItemNbt(banner.nbt)), 'banner patterns come back identical');
}

// ---- 5. dyed leather armour ---------------------------------------------
{
  const helm = { id: 298, count: 1, damage: 0, nbt: { display: { color: 0x00ff88 } } };
  const { nbt, item } = roundTrip(helm);
  eq(nbt.tag.display.color.value, 0x00ff88, 'leather colour is written as an int');
  ok(same(item.nbt, canonItemNbt(helm.nbt)), 'leather colour comes back identical');
}

// ---- 6. shulker box holding two enchanted items -------------------------
{
  const gem = { id: 'minecraft:diamond', Count: 3, Slot: 0, tag: { display: { Name: '{"text":"Gem"}' } } };
  const blade = { id: 'minecraft:iron_sword', Count: 1, Slot: 4, tag: { ench: [{ id: 17, lvl: 2 }] } };
  const shulker = {
    id: 219, count: 1, damage: 0,
    nbt: { BlockEntityTag: { id: 'minecraft:shulker_box', Items: [gem, blade] } },
  };
  const { nbt, item } = roundTrip(shulker);
  const inner = nbt.tag.BlockEntityTag.Items;
  ok(Array.isArray(inner) && inner.length === 2, 'two nested items are written');
  const slots = inner.map((c) => c.Slot.value);
  eq(slots.join(','), '0,4', 'nested slots are kept');
  ok(inner[1].tag.ench[0].lvl.value === 2, 'nested enchantment is kept');
  const backInner = item.nbt.BlockEntityTag.Items;
  ok(backInner[0].id === 'minecraft:diamond' && backInner[0].Count === 3, 'nested gem id and count come back');
  ok(backInner[0].tag.display.Name === '{"text":"Gem"}', 'nested custom name comes back');
  eq(backInner[1].tag.ench[0].lvl, 2, 'nested enchantment comes back');
  ok(same(item.nbt, canonItemNbt(shulker.nbt)), 'shulker tag with nested items comes back identical');
  // an engine stack given as a nested entry is converted too
  const engineShulker = { id: 219, count: 1, damage: 0, nbt: { BlockEntityTag: { Items: [{ id: 264, count: 2, nbt: null }] } } };
  const r3 = roundTrip(engineShulker);
  eq(r3.nbt.tag.BlockEntityTag.Items[0].id, 'minecraft:diamond', 'nested engine stack is written as a vanilla item');
  eq(r3.nbt.tag.BlockEntityTag.Items[0].Count.value, 2, 'nested engine stack keeps its count');
}

// ---- 7. firework and attribute modifiers --------------------------------
{
  const rocket = {
    id: 401, count: 2, damage: 0,
    nbt: {
      Fireworks: { Flight: 2, Explosions: [{ Type: 1, Colors: [16711680, 65280], Trail: 1, Flicker: 0 }] },
      FireworkItem: 0,
    },
  };
  const { nbt, item } = roundTrip(rocket);
  eq(nbt.tag.Fireworks.Flight.value, 2, 'firework flight is written');
  eq(nbt.tag.Fireworks.Explosions[0].Colors.value.length, 2, 'firework colours are written');
  ok(same(item.nbt, canonItemNbt(rocket.nbt)), 'firework comes back identical');

  const boots = {
    id: 301, count: 1, damage: 0,
    nbt: {
      AttributeModifiers: [
        { AttributeName: 'generic.movementSpeed', Name: 'boost', Amount: 0.04, Operation: 0, UUID: [1, 2, 3, 4], Slot: 'feet' },
        { AttributeName: 'generic.armor', Name: 'plate', Amount: 2, Operation: 0, UUID: [5, 6, 7, 8], Slot: 'feet' },
      ],
    },
  };
  const r2 = roundTrip(boots);
  ok(Array.isArray(r2.nbt.tag.AttributeModifiers) && r2.nbt.tag.AttributeModifiers.length === 2, 'two attribute modifiers written');
  eq(r2.nbt.tag.AttributeModifiers[0].Amount.value, 0.04, 'modifier amount keeps the double');
  ok(same(r2.item.nbt, canonItemNbt(boots.nbt)), 'attribute modifiers come back identical');
}

// ---- 8. container slot list through full NBT ----------------------------
{
  const chest = new Array(27).fill(null);
  chest[0] = { id: 264, count: 64, damage: 0, nbt: { display: { Name: '{"text":"Stack"}' } } };
  chest[13] = { id: 276, count: 1, damage: 40, nbt: { Damage: 40, ench: [{ id: 16, lvl: 4 }] } };
  chest[26] = { id: 373, count: 1, damage: 0, nbt: { Potion: 'minecraft:swiftness' } };
  const written = stackToNbt(chest, opts);
  const bytes = writeNbt('', { Items: new ListTag(TAG.COMPOUND, written) });
  const back = plain(readNbt(bytes).value).Items;
  const reloaded = stackFromNbt(back, { ...opts, size: 27 });
  eq(written.length, 3, 'three filled slots written, 24 empty slots skipped');
  eq(reloaded.length, 27, 'the list comes back with 27 slots');
  ok(reloaded[0] && reloaded[0].id === 264 && reloaded[0].count === 64, 'slot 0 item is back');
  ok(reloaded[13] && reloaded[13].nbt.ench[0].lvl === 4, 'slot 13 enchantment is back');
  let empty = 0;
  for (let i = 0; i < 27; i++) if (!reloaded[i]) empty++;
  eq(empty, 24, '24 slots are still empty');
  ok(same(reloaded[13].nbt, canonItemNbt(chest[13].nbt)), 'slot 13 tag is identical');
}

// ---- 9. the old writer would fail this test -----------------------------
{
  // The old itemTag wrote only id, Count, Slot and Damage. Prove the new
  // writer adds the rest, so this test fails on that code.
  const item = { id: 276, count: 1, damage: 0, nbt: { ench: [{ id: 16, lvl: 5 }], display: { Name: '{"text":"X"}' } } };
  const nbt = itemToNbt(item, opts);
  const keys = Object.keys(nbt.tag || {});
  ok(keys.includes('ench') && keys.includes('display'), 'old writer (id/Count/Slot/Damage only) fails here: tag has ' + keys.join(','));
}

// ---- summary -------------------------------------------------------------
console.log(fails ? ('item nbt: ' + fails + ' FAILED') : 'item nbt: all checks passed');
if (fails) process.exitCode = 1;
