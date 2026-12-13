// Lingering potion as its own 26.3 item: id, own icon, potion components.
// Run: node tests/test-lingering-item.mjs
import fs from 'node:fs';
import { itemToNbt, itemFromNbt } from '../app/js/world/itemnbt.js';
import { generatedTexture } from '../app/js/render/gen-textures.js';
import { ItemRenderer } from '../app/js/render/item-renderer.js';

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };

const itemsJson = JSON.parse(fs.readFileSync(new URL('../app/data/items.json', import.meta.url), 'utf8'));
const list = Array.isArray(itemsJson) ? itemsJson : itemsJson.items;
const byId = new Map(list.map((it) => [it.id, it]));
const NAMES = { 373: 'minecraft:potion', 441: 'minecraft:lingering_potion' };
const opts = { nameForId: (id) => NAMES[id] || null, idForName: (n) => Object.keys(NAMES).find((k) => NAMES[k] === n) };

// ---- 1. the item exists and is not an alias of the splash potion ----------
{
  const li = byId.get(441), sp = byId.get(373);
  ok(!!li, 'items.json has id 441');
  ok(li && li.name === 'lingering_potion', 'id 441 is named lingering_potion');
  ok(li && li.stackSize === 1, 'a lingering potion stacks to 1');
  ok(sp && sp.name === 'potion' && li.name !== sp.name, 'it is a different item from the splash potion');
}

// ---- 2. its own generated sprite (not the splash image) -------------------
{
  const t = generatedTexture('item/lingering_potion');
  ok(!!t && t.width === 16 && t.height === 16 && t.data.length === 1024, 'generated 16x16 lingering sprite');
  const opaque = t ? [...t.data].filter((v, i) => i % 4 === 3 && v > 0).length : 0;
  ok(opaque > 60, 'the sprite has real pixels (' + opaque + ')');
  const ov = generatedTexture('item/potion_overlay');
  ok(!!ov && ov.data.length === 1024, 'generated potion overlay sprite');
  ok(!Buffer.from(t.data).equals(Buffer.from(ov.data)), 'the bottle and the overlay are different sprites');
  const a = generatedTexture('item/lingering_potion'), b = generatedTexture('item/lingering_potion');
  ok(Buffer.from(a.data).equals(Buffer.from(b.data)), 'the sprite is stable (same pixels every call)');
}

// ---- 3. model resolution: own layers, tinted overlay ---------------------
{
  const fake = { models: new Map(), game: { items: { name: (id) => (id === 441 ? 'lingering_potion' : 'potion'), potionColor: () => 0x2e9b4a } } };
  const m = ItemRenderer.prototype.modelFor.call(fake, { id: 441, count: 1, damage: 0, nbt: null });
  ok(m.kind === 'generated', 'the lingering potion uses a generated icon model');
  ok(m.layers.indexOf('item/lingering_potion') >= 0, 'the lingering sprite is its bottom layer');
  ok(m.layers.indexOf('item/splash_potion') < 0, 'it never uses the splash potion sprite');
  ok(m.layers[0] === 'item/potion_overlay', 'the tinted liquid overlay is the top layer');
  const tint = ItemRenderer.prototype.layerTint.call(fake, { id: 441, damage: 0, nbt: null }, 0);
  ok(tint === 0x2e9b4a, 'layer 0 takes the potion colour');
  ok(ItemRenderer.prototype.layerTint.call(fake, { id: 441, damage: 0, nbt: null }, 1) === 0xffffff, 'the bottle itself is not tinted');
}

// ---- 4. icon cache keys differ per potion --------------------------------
{
  const fake = { game: { items: { nbt: (it) => it.nbt } } };
  const poison = { id: 441, count: 1, damage: 0, nbt: { CustomPotionEffects: [{ Id: 19, Amplifier: 0, Duration: 200, ShowParticles: 1 }] } };
  const harm = { id: 441, count: 1, damage: 0, nbt: { CustomPotionEffects: [{ Id: 7, Amplifier: 0, Duration: 1, ShowParticles: 1 }] } };
  const kp = ItemRenderer.prototype.iconKey.call(fake, poison);
  const kh = ItemRenderer.prototype.iconKey.call(fake, harm);
  ok(kp !== kh, 'two different potion effects get different icon keys');
}

// ---- 5. potion components and colour in both forms -----------------------
{
  const stack = {
    id: 441, count: 1, damage: 0,
    nbt: {
      CustomPotionEffects: [{ Id: 19, Amplifier: 1, Duration: 300, ShowParticles: 1 }],
      CustomPotionColor: 0x3fae5a,
    },
  };
  const nbt = itemToNbt(stack, opts);
  ok(nbt.id === 'minecraft:lingering_potion', 'written id is minecraft:lingering_potion');
  ok(nbt.count.value === 1, '26.3 count is written');
  const pc = nbt.components && nbt.components['minecraft:potion_contents'];
  ok(!!pc, 'components carry minecraft:potion_contents');
  ok(pc && Array.isArray(pc.custom_effects) && pc.custom_effects.length === 1, 'the effect is in potion_contents');
  ok(pc && pc.custom_effects[0].id === 'minecraft:poison', 'effect id is the vanilla name');
  ok(pc && pc.custom_effects[0].amplifier.value === 1, 'amplifier survives');
  ok(pc && pc.custom_effects[0].duration.value === 300, 'duration survives');
  ok(pc && pc.custom_color && pc.custom_color.value === 0x3fae5a, 'the potion colour is in potion_contents');
  const legacyColor = nbt.tag && nbt.tag.CustomPotionColor;
  ok(!!legacyColor && (legacyColor.value !== undefined ? legacyColor.value : legacyColor) === 0x3fae5a, 'the legacy tag keeps the colour too');

  const back = itemFromNbt(nbt, opts);
  ok(back && back.id === 441, 'reload gives id 441');
  ok(back && back.nbt.CustomPotionEffects[0].Duration === 300, 'reload keeps the duration');
  ok(back && back.nbt.CustomPotionColor === 0x3fae5a, 'reload keeps the colour');

  // a 26.3-only item (components, no tag) must read the same way
  const compOnly = { id: 'minecraft:lingering_potion', count: 1, components: nbt.components };
  const back2 = itemFromNbt(compOnly, opts);
  ok(back2 && back2.id === 441, 'components-only item reads as id 441');
  ok(back2 && back2.nbt.CustomPotionColor === 0x3fae5a, 'components-only item keeps the colour');
  ok(back2 && back2.nbt.CustomPotionEffects[0].Id === 19, 'components-only item keeps the effect');
}

console.log(fails ? ('FAILED ' + fails) : 'lingering item: all checks passed');
process.exit(fails ? 1 : 0);
