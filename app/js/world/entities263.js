// entities263.js — native 26.3 entity registry (161 EntityTypes in registry order).
// 1.8 entities use different numeric ids; 26.3 ids are registry ids. Width and
// height are the native EntityType dimensions (used for hitboxes/spawn checks).

let entities = [];
let byName = new Map();

export function initEntities263(data) {
  const src = Array.isArray(data) ? data : data?.entities;
  if (!Array.isArray(src) || src.length !== 161) {
    throw new Error('mc263 entities: expected 161 entries, got ' + (src ? src.length : 'none'));
  }
  entities = src.slice();
  byName = new Map();
  for (const entity of entities) {
    if (!Number.isInteger(entity.id) || entity.id < 0 || entity.id >= entities.length) throw new Error('bad entity id ' + entity.id);
    byName.set(entity.name, entity);
  }
  return api;
}

export async function loadEntities263(url = 'data/mc263-entities.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('mc263 entities fetch failed: ' + res.status);
  return initEntities263(await res.json());
}

export function getEntity263(id) { return entities[id] || null; }
export function getEntity263ByName(name) { return byName.get(name) || null; }
export function entityCount263() { return entities.length; }
export function entitySize263(name) {
  const e = byName.get(name);
  if (!e) throw new Error('unknown 26.3 entity: ' + name);
  return { width: e.width, height: e.height };
}
export { entities as entities263 };

const api = { initEntities263, loadEntities263, getEntity263, getEntity263ByName, entityCount263, entitySize263 };
export default api;
