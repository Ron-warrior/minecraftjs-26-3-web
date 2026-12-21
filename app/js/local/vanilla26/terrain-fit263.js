// terrain-fit263.js — compatibility facade for the 26.3 Beardifier.
//
// Item 10 applied terrain adaptation after painting (a post-generation pass).
// Item 11 replaces that approximation with the real Beardifier in the density
// stage: `beard_thin`, `beard_box`, `bury` and `encapsulate` are density
// contributions sampled per block, exactly as Beardifier.java does. The real
// implementation, kernel table and helpers live in beardifier263.js; this
// module keeps the old import path and helper names for callers and tests.

export {
  BEARD_KERNEL_RADIUS,
  BEARD_KERNEL_SIZE,
  MAX_BURY_DISTANCE,
  TERRAIN_ADAPTATIONS,
  BEARD_ADAPT,
  normalizeAdaptation263,
  terrainAdaptationForPiece,
  pieceBox263,
  packCell263,
  normalizeCellSet263,
  beardKernel,
  isInKernelRange,
  beardContribution,
  buryContribution,
  sampleBeardifier,
  createBeardifier263,
  encodeBeardifier263,
} from './beardifier263.js';
