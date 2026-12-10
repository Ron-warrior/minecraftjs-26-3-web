// items263.js — native 26.3 item registry (1,658 items).
// 1.8 items are numeric ids + metadata/damage; 26.3 items are numeric ids plus
// data components. This registry is the id/name/stack-size base; component
// defaults live in the item-component tables (B's item-defaults, A's
// item-slot-777 wire engine).
//
// Call initItems263(data) once (tests read the JSON; the browser can use
// loadItems263()). Keeping the data out of a top-level JSON import avoids an
// import-attribute dependency in the rest of the client.

let items = [];
let byName = new Map();

export function initItems263(data) {
  const src = Array.isArray(data) ? data : data?.items;
  if (!Array.isArray(src) || src.length !== 1658) {
    throw new Error('mc263 items: expected 1,658 entries, got ' + (src ? src.length : 'none'));
  }
  items = src.slice();
  byName = new Map();
  for (const item of items) {
    if (!Number.isInteger(item.id) || item.id < 0 || item.id >= items.length) throw new Error('bad item id ' + item.id);
    byName.set(item.name, item);
  }
  return api;
}

export async function loadItems263(url = 'data/mc263-items.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('mc263 items fetch failed: ' + res.status);
  return initItems263(await res.json());
}

export function getItem263(id) { return items[id] || null; }
export function getItem263ByName(name) { return byName.get(name) || null; }
export function itemCount263() { return items.length; }
export function itemStackSize263(name) {
  const i = byName.get(name);
  if (!i) throw new Error('unknown 26.3 item: ' + name);
  return i.stackSize;
}
export function isItem263(name) { return byName.has(name); }
export { items as items263 };

const api = { initItems263, loadItems263, getItem263, getItem263ByName, itemCount263, itemStackSize263, isItem263 };
export default api;
