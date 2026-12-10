// entityData263.js — native 26.3 EntityDataSerializers registry.
// 44 serializer ids (BYTE, INT, ITEM_STACK, BLOCK_STATE, PARTICLE, …). These
// ids describe how each synched entity metadata value is encoded on the wire.

let serializers = [];
let byName = new Map();

export function initEntityDataSerializers263(data) {
  const src = Array.isArray(data) ? data : data?.serializers;
  if (!Array.isArray(src) || src.length !== 44) {
    throw new Error('mc263 entity data serializers: expected 44 entries, got ' + (src ? src.length : 'none'));
  }
  serializers = src.slice().sort((a, b) => a.id - b.id);
  byName = new Map();
  for (let i = 0; i < serializers.length; i++) {
    if (serializers[i].id !== i) throw new Error('mc263 entity data serializers: expected id ' + i + ', got ' + serializers[i].id);
    byName.set(serializers[i].name, i);
  }
  return api;
}

export async function loadEntityDataSerializers263(url = 'data/mc263-entity-data-serializers.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('mc263 entity data serializers fetch failed: ' + res.status);
  return initEntityDataSerializers263(await res.json());
}

export function entityDataSerializer263(id) { return serializers[id]?.name ?? null; }
export function entityDataSerializerId263(name) { return byName.has(name) ? byName.get(name) : null; }
export function entityDataSerializerCount263() { return serializers.length; }
export { serializers as entityDataSerializers263 };

const api = {
  initEntityDataSerializers263, loadEntityDataSerializers263, entityDataSerializer263,
  entityDataSerializerId263, entityDataSerializerCount263,
};
export default api;
