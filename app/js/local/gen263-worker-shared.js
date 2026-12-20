// Worker-side stand-in for ../modules/shared.js.
//
// The adapter imports the 26.3 registries through the module boundary. In a
// browser that boundary reads window.__mcShared; a worker has no window, so
// shared.js would fall back to importing the core GUI modules (screens, fonts,
// renderer) and crash. The worker bundle maps the specifier to this file, which
// exports only the registries the adapter uses.
export { initBiomes263, getBiome263, getBiome263ByName } from '../world/biomes263.js';
export { initBlocks263, blockForState, defaultState263, isAir263, stateCount263, stateRange263, stateWith263, valueOfState263, getBlock263ByName, properties263, isSolidRender263 } from '../world/blocks263.js';
export { readNbt, plain } from '../world/nbt.js';
export { resolveState263 } from '../world/blockstates263.js';
export { blockState263FromCell, cellFromState263, blockName263, isIds263Ready, itemName263 } from '../world/ids263.js';
export { JavaRandom } from '../util/jrandom.js';
export { md5Bytes } from '../util/uuid-md5.js';
export { mcrsSync } from '../../mcrs/loader.js';
export { renderStateCount263, faceMask263, shade263, renderShape263, solidRender263, emission263, lightOpacity263 } from '../world/render263.js';
export { grassColor263, foliageColor263, dryFoliageColor263, waterColor263 } from '../render/tint263.js';
