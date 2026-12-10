// itemDefaults263.js — native 26.3 item data-component defaults.
//
// In 26.3 an ItemStack is an item id + count + component patch. The vanilla
// defaults for all 1,658 items are here (69 component keys): max stack size,
// max damage, food, tool rules, attributes, enchantability, rarity, item model
// and name, etc. Wire patches (A's item-slot-777) override these per stack.
//
// This is data only; the 26.3 ItemStack/inventory semantics are the next layer.

let items = [];
let byName = new Map();
let attributeNames = [];
let componentNames = new Set();

export function initItemDefaults263(data) {
  const src = Array.isArray(data) ? data : data?.items;
  if (!Array.isArray(src) || src.length !== 1658) {
    throw new Error('mc263 item defaults: expected 1,658 entries, got ' + (src ? src.length : 'none'));
  }
  items = src.slice();
  byName = new Map();
  componentNames = new Set();
  attributeNames = data?.attributeNames || [];
  for (const item of items) {
    if (!item.name || !item.defaults || typeof item.defaults !== 'object') throw new Error('bad item defaults ' + item.name);
    byName.set(item.name, item);
    for (const k of Object.keys(item.defaults)) componentNames.add(k);
  }
  return api;
}

export async function loadItemDefaults263(url = 'data/mc263-item-defaults.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('mc263 item defaults fetch failed: ' + res.status);
  return initItemDefaults263(await res.json());
}

export function getItemDefaults263(name) { return byName.get(name) || null; }
export function itemDefault263(name, component) {
  return byName.get(name)?.defaults?.[component];
}
export function itemDefaultMaxStack263(name) {
  const v = itemDefault263(name, 'max_stack_size');
  return v === undefined ? 64 : v;
}
export function itemDefaultsCount263() { return items.length; }
export function itemComponentNames263() { return [...componentNames]; }
export function itemAttributeNames263() { return attributeNames.slice(); }
export { items as itemDefaults263 };

const api = {
  initItemDefaults263, loadItemDefaults263, getItemDefaults263,
  itemDefault263, itemDefaultMaxStack263, itemDefaultsCount263,
  itemComponentNames263, itemAttributeNames263,
};
export default api;
