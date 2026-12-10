// Vanilla 1.8 block material/opacity model for populate-stage block reads.
//
// Sources (1.8 MCP decompiles, not in this repo):
//   Material.java — isSolid()/blocksMovement()/isLiquid() defaults (true/
//     true/false); MaterialTransparent (air: all false); MaterialLiquid
//     (liquid, no movement); MaterialLogic (plants/snow: no movement — solid
//     flag unused at gen, treated non-solid); leaves = plain Material
//     (solid + movement, translucent).
//   Block.java:296 — lightOpacity = isOpaqueCube() ? 255 : 0, and NONE of
//     water/lava/leaves/ice/glass override it, so the Chunk heightMap
//     (generateHeightMap: first block with getLightOpacity() != 0, value =
//     y+1) sees OPAQUE FULL CUBES ONLY. Water, lava, leaves and ice are all
//     skipped by getHeight.
//
// States are id<<4|meta (worldgen.js sections contract).
const DEF = { s: 1, m: 1, op: 255 }; // solid opaque cube
const AIR = { s: 0, m: 0, op: 0 };
const LIQ = { s: 1, m: 0, liq: 1, op: 0 };       // water / lava
const LEAF = { s: 1, m: 1, leaf: 1, op: 0 };     // leaves
const SOFT = { s: 0, m: 0, op: 0 };              // plants, snow layer, etc.
const TRANSPARENT_SOLID = { s: 1, m: 1, op: 0 }; // ice, chest, spawner...

const OVERRIDES = {
  0: AIR,
  8: LIQ, 9: LIQ, 10: LIQ, 11: LIQ,
  18: LEAF, 19: LEAF, 193: LEAF,
  6: SOFT, 31: SOFT, 32: SOFT, 37: SOFT, 38: SOFT, 39: SOFT, 40: SOFT,
  50: SOFT, 51: SOFT, 55: SOFT, 59: SOFT, 63: SOFT, 64: SOFT, 65: SOFT,
  66: SOFT, 68: SOFT, 69: SOFT, 70: SOFT, 71: SOFT, 72: SOFT, 75: SOFT,
  76: SOFT, 77: SOFT, 78: SOFT, 83: SOFT, 104: SOFT, 105: SOFT, 106: SOFT,
  111: SOFT, 115: SOFT, 127: SOFT, 131: SOFT, 132: SOFT, 140: SOFT, 141: SOFT,
  142: SOFT, 143: SOFT, 147: SOFT, 148: SOFT, 150: SOFT, 154: SOFT, 157: SOFT,
  171: SOFT, 175: SOFT, 178: SOFT,
  52: TRANSPARENT_SOLID, 54: TRANSPARENT_SOLID, 79: TRANSPARENT_SOLID,
  20: TRANSPARENT_SOLID, 95: TRANSPARENT_SOLID, 101: TRANSPARENT_SOLID,
  102: TRANSPARENT_SOLID, 160: TRANSPARENT_SOLID,
};

export const idOf = (st) => st >> 4;
export const isAirState = (st) => st === 0;

function mat(id) {
  return OVERRIDES[id] || DEF;
}
// material.isSolid()
export const matIsSolid = (id) => !!mat(id).s;
// material.blocksMovement() (leaves count — getTopSolidOrLiquidBlock
// excludes them explicitly)
export const matBlocksMove = (id) => !!mat(id).m;
// material.isLiquid()
export const matIsLiquid = (id) => !!mat(id).liq;
export const matIsLeaves = (id) => !!mat(id).leaf;
// block.getLightOpacity()
export const matOpacity = (id) => mat(id).op;
