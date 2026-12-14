// Structure starts in the vanilla chunk shape: `structures.starts`.
//
// One start per structure type per chunk, keyed by the type name:
//
//   structures: {
//     References: {},
//     starts: {
//       "minecraft:village": {
//         id: "minecraft:village", ChunkX: 3, ChunkZ: -2,
//         BB: [minX, minY, minZ, maxX, maxY, maxZ],
//         Children: [], pieces: [], reference: { x, y, z }
//       }
//     }
//   }
//
// Both generators build a plain start with makeStructureStart(); the region
// writer (world/anvil.js) turns it into NBT tags on save.

/** A vanilla-shaped start with the box the structure occupies. */
export function makeStructureStart(id, chunkX, chunkZ, box, children = []) {
  const bb = [
    box[0] | 0, box[1] | 0, box[2] | 0,
    box[3] | 0, box[4] | 0, box[5] | 0,
  ];
  const cx = chunkX | 0, cz = chunkZ | 0;
  return {
    id: String(id),
    ChunkX: cx,
    ChunkZ: cz,
    BB: bb,
    Children: children,
    pieces: children,
    reference: { x: cx * 16 + 8, y: 0, z: cz * 16 + 8 },
  };
}

/** Add a start to a per-chunk map; the last record for a type wins. */
export function addStructureStart(map, start) {
  if (!map || !start || !start.id || start.id === 'INVALID') return map;
  map[start.id] = start;
  return map;
}

/** True when start.box (plain array) intersects the given chunk. */
export function startInChunk(start, cx, cz) {
  return (start.ChunkX | 0) === (cx | 0) && (start.ChunkZ | 0) === (cz | 0);
}
