// biomes263.js — native 26.3 biome registry (67 biomes, ids 0..66).
//
// Chunk263 stores native biome ids. This registry maps them to names, colours,
// temperature/precipitation and the 26.3 effect block (sky/fog/water colours,
// ambient/mood/music sounds) used by the native renderer/audio paths.
//
// The 1.8 biome table in biomes.js remains for the legacy path.

let biomes = [];
let byName = new Map();

export function initBiomes263(data) {
  const src = Array.isArray(data) ? data : data?.biomes;
  if (!Array.isArray(src) || src.length !== 67) {
    throw new Error('mc263 biomes: expected 67 entries, got ' + (src ? src.length : 'none'));
  }
  biomes = src.slice().sort((a, b) => a.id - b.id);
  byName = new Map();
  for (let i = 0; i < biomes.length; i++) {
    if (biomes[i].id !== i) throw new Error('mc263 biomes: expected id ' + i + ', got ' + biomes[i].id);
    byName.set(biomes[i].name, biomes[i]);
    byName.set('minecraft:' + biomes[i].name, biomes[i]);
  }
  return api;
}

export async function loadBiomes263(url = 'data/mc263-biomes.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('mc263 biomes fetch failed: ' + res.status);
  return initBiomes263(await res.json());
}

export function getBiome263(id) { return biomes[id] || null; }
export function getBiome263ByName(name) { return byName.get(name) || null; }
export function biomeCount263() { return biomes.length; }
export function biomeColor263(id) {
  // Some 26.3 biome reports carry color 0 (no grass tint set). Treat 0 as
  // missing so the map does not render those biomes black.
  const c = biomes[id]?.color;
  return (Number.isInteger(c) && c > 0) ? c : 0x79c05a;
}
export function biomeEffects263(id) { return biomes[id]?.effects || null; }
export { biomes as biomes263 };

const api = { initBiomes263, loadBiomes263, getBiome263, getBiome263ByName, biomeCount263, biomeColor263, biomeEffects263 };
export default api;
