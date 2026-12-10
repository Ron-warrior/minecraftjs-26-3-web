// blockEntities263.js — native 26.3 block-entity type registry.
// 49 types in BuiltInRegistries.BLOCK_ENTITY_TYPE order. Chunk263 keeps the
// wire block-entity records verbatim; this maps their names to ids and back.

let types = [];
let byName = new Map();

export function initBlockEntityTypes263(data) {
  const src = Array.isArray(data) ? data : data?.types;
  if (!Array.isArray(src) || src.length !== 49) {
    throw new Error('mc263 block entity types: expected 49 entries, got ' + (src ? src.length : 'none'));
  }
  types = src.slice();
  byName = new Map(types.map((name, id) => [name, id]));
  return api;
}

export async function loadBlockEntityTypes263(url = 'data/mc263-block-entity-types.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('mc263 block entity types fetch failed: ' + res.status);
  return initBlockEntityTypes263(await res.json());
}

export function blockEntityType263(id) { return id >= 0 && id < types.length ? types[id] : null; }
export function blockEntityTypeId263(name) { return byName.has(name) ? byName.get(name) : null; }
export function blockEntityTypeCount263() { return types.length; }
export { types as blockEntityTypes263 };

const api = { initBlockEntityTypes263, loadBlockEntityTypes263, blockEntityType263, blockEntityTypeId263, blockEntityTypeCount263 };
export default api;
