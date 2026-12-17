// biome-live263.js — live biome queries that prefer native 26.3 biomes.
//
// Client chunks carry a native 26.3 biome id per column once the 26.3
// generator streams them (World.getBiome263(x, z) -> 0..66, or null for
// legacy 1.8 worlds/saves). These helpers return the 26.3 biome row when it
// exists and fall back to the legacy 1.8 table in world/biomes.js otherwise.
import { biomeInfo, biomeRainType } from './biomes.js';
import { getBiome263 } from './biomes263.js';

export function biome263At(world, x, z) {
  try {
    const id = world?.getBiome263?.(x, z);
    if (id === null || id === undefined || id < 0) return null;
    return getBiome263(id) || null;
  } catch { return null; }
}

// Row shaped like the legacy biomeInfo() rows plus the 26.3 fields.
export function biomeInfoLive(world, x, z, y = 64) {
  const b = biome263At(world, x, z);
  if (b) {
    const temp = typeof b.temperature === 'number' ? b.temperature : 0.8;
    const hasPrecip = b.has_precipitation !== false && b.precipitation !== 'none';
    return {
      ...b,
      temperature: temp,
      rainfall: typeof b.rainfall === 'number' ? b.rainfall : 0.4,
      precipitation: !hasPrecip ? 'none' : (temp < 0.15 ? 'snow' : 'rain'),
      is263: true,
    };
  }
  const legacy = biomeInfo(world.getBiome(x, z, y));
  return { ...legacy, is263: false };
}

export function biomeRainTypeLive(world, x, z, y = 64) {
  const b = biome263At(world, x, z);
  if (b) {
    if (b.has_precipitation === false || b.precipitation === 'none') return 'none';
    const t = typeof b.temperature === 'number' ? b.temperature : 0.8;
    if (t < 0.15) return 'snow';
    return 'rain';
  }
  return biomeRainType(world.getBiome(x, z, y), y);
}
