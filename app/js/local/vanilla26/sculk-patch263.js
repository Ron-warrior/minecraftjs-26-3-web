// sculk-patch263.js — real 26.3 sculk_patch feature.
//
// Port of the vanilla 26.3 code paths used by world generation:
//   net.minecraft.world.level.levelgen.feature.SculkPatchFeature
//   net.minecraft.world.level.block.SculkSpreader (world-gen spreader)
//   net.minecraft.world.level.block.SculkSpreader$ChargeCursor
//   net.minecraft.world.level.block.SculkBehaviour$1 (DEFAULT)
//   net.minecraft.world.level.block.SculkBlock
//   net.minecraft.world.level.block.SculkVeinBlock
//   net.minecraft.world.level.block.MultifaceSpreader
//   net.minecraft.world.level.block.MultifaceBlock
//
// The world-generation spreader is created with
//   new SculkSpreader(true, BlockTags.SCULK_REPLACEABLE_WORLD_GEN, 50, 1, 5, 10)
// so isWorldGeneration is true. That removes the runtime-only cursor merging
// and level-event feedback from updateCursors; cursor order, RNG draws and
// block writes stay exact.

const f = Math.fround;

// Direction.values() order: DOWN, UP, NORTH, SOUTH, WEST, EAST.
const DIRS = [
  [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0],
];
const FACE_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'];
const DIR_AXIS = [1, 1, 2, 2, 0, 0]; // y, y, z, z, x, x
const SCULK_NON_CORNER = [
  [0, -1, -1], [-1, 0, -1], [0, 0, -1], [1, 0, -1], [0, 1, -1],
  [-1, -1, 0], [0, -1, 0], [1, -1, 0], [-1, 0, 0], [1, 0, 0], [-1, 1, 0], [0, 1, 0], [1, 1, 0],
  [0, -1, 1], [-1, 0, 1], [0, 0, 1], [1, 0, 1], [0, 1, 1],
];
const WATER_FLUID_BLOCKS = new Set(['water', 'bubble_column', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant']);
// BlockState.canBeReplaced() for the blocks a sculk patch can meet in worldgen.
const REPLACEABLE_BLOCKS = new Set([
  'air', 'cave_air', 'void_air', 'water', 'lava', 'short_grass', 'tall_grass', 'fern', 'large_fern',
  'dead_bush', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant', 'sugar_cane', 'bamboo', 'snow',
  'fire', 'soul_fire', 'vine', 'glow_lichen', 'hanging_roots', 'spore_blossom', 'big_dripleaf',
  'small_dripleaf', 'dandelion', 'poppy', 'blue_orchid', 'allium', 'azure_bluet', 'red_tulip',
  'orange_tulip', 'white_tulip', 'pink_tulip', 'oxeye_daisy', 'cornflower', 'lily_of_the_valley',
  'wither_rose', 'torchflower', 'closed_eyeblossom', 'open_eyeblossom', 'pink_petals', 'wildflowers',
  'leaf_litter', 'bush', 'firefly_bush', 'short_dry_grass', 'tall_dry_grass', 'sunflower', 'lilac',
  'rose_bush', 'peony', 'pitcher_plant', 'sweet_berry_bush', 'oak_sapling', 'spruce_sapling',
  'birch_sapling', 'jungle_sapling', 'acacia_sapling', 'dark_oak_sapling', 'cherry_sapling',
  'pale_oak_sapling', 'structure_void', 'light', 'bubble_column',
]);

// World-gen spreader constants (SculkSpreader.createWorldGenSpreader).
const GROWTH_SPAWN_COST = 50;
const NO_GROWTH_RADIUS = 1;
const CHARGE_DECAY_RATE = 5;
const ADDITIONAL_DECAY_RATE = 10;
const MAX_CHARGE = 1000;
const MAX_CURSORS = 32;
const MAX_CURSOR_DISTANCE = 144; // canMoveToPos: x/z squared distance <= 12^2

function nameOf(api, state) {
  return api.blockForState(state)?.name || '';
}

function isAir(api, state) {
  return api.isAir(state);
}

function isSolid(api, state) {
  return api.isSolidBlock(state);
}

function isSculkBehaviour(api, state) {
  const n = nameOf(api, state);
  return n === 'sculk' || n === 'sculk_vein';
}

function isWaterSource(api, state) {
  if (nameOf(api, state) !== 'water') return false;
  const lvl = api.valueOfState(state, 'level');
  return lvl === undefined || lvl === null || lvl === '0';
}

function hasWaterlogged(api, state) {
  try {
    return api.valueOfState(state, 'waterlogged') === 'true';
  } catch {
    return false;
  }
}

function stateFluidName(api, state) {
  const n = nameOf(api, state);
  if (WATER_FLUID_BLOCKS.has(n) || hasWaterlogged(api, state)) return 'water';
  if (n === 'lava') return 'lava';
  return 'empty';
}

function waterFluidSource(api, state) {
  const n = nameOf(api, state);
  if (n === 'water') return isWaterSource(api, state);
  if (hasWaterlogged(api, state)) return true;
  return WATER_FLUID_BLOCKS.has(n) && n !== 'water' && n !== 'bubble_column';
}

function stateCanBeReplaced(api, state) {
  return isAir(api, state) || REPLACEABLE_BLOCKS.has(nameOf(api, state));
}

function stateTag(api, world, state, tag) {
  return api.stateTag(state, world, tag);
}

function hasFace(api, state, dirIdx) {
  if (nameOf(api, state) !== 'sculk_vein') return false;
  return api.valueOfState(state, FACE_NAMES[dirIdx]) === 'true';
}

function withFace(api, state, dirIdx, val) {
  const props = {};
  for (const p of api.properties('sculk_vein')) {
    props[p.name] = p.name === FACE_NAMES[dirIdx] ? (val ? 'true' : 'false') : api.valueOfState(state, p.name);
  }
  return api.stateWith('sculk_vein', props);
}

function availableFaces(api, state) {
  // MultifaceBlock.availableFaces: non-multiface blocks return an empty set.
  if (nameOf(api, state) !== 'sculk_vein') return [];
  const out = [];
  for (let d = 0; d < 6; d++) if (hasFace(api, state, d)) out.push(d);
  return out;
}

function hasAnyFace(api, state) {
  for (let d = 0; d < 6; d++) if (hasFace(api, state, d)) return true;
  return false;
}

function setBlock(api, ctx, x, y, z, state) {
  if (!ctx.world.ensureCanWrite(x, y, z)) return false;
  if (!ctx.world.setState(x, y, z, state)) return false;
  if (ctx.onPlace) ctx.onPlace(ctx.featureId, x, y, z, state, null, ctx.decorChunk);
  return true;
}

// ---- blocks ---------------------------------------------------------------

function canAttachTo(api, world, face, nx, ny, nz) {
  // Block.isFaceFull(getBlockSupportShape) || Block.isFaceFull(getCollisionShape)
  // full-cube approximation from the block registry.
  return isSolid(api, world.stateAt(nx, ny, nz));
}

function isValidStateForPlacement(api, world, targetState, tx, ty, tz, face) {
  if (nameOf(api, targetState) === 'sculk_vein' && hasFace(api, targetState, face)) return false;
  const d = DIRS[face];
  return canAttachTo(api, world, face, tx + d[0], ty + d[1], tz + d[2]);
}

function veinSpreaderStateCanBeReplaced(api, world, ox, oy, oz, tx, ty, tz, face, targetState) {
  const fd = DIRS[face];
  const nb = world.stateAt(tx + fd[0], ty + fd[1], tz + fd[2]);
  const nbn = nameOf(api, nb);
  if (nbn === 'sculk' || nbn === 'sculk_catalyst' || nbn === 'moving_piston') return false;
  if (Math.abs(ox - tx) + Math.abs(oy - ty) + Math.abs(oz - tz) === 2) {
    const opp = DIRS[face ^ 1];
    if (isSolid(api, world.stateAt(ox + opp[0], oy + opp[1], oz + opp[2]))) return false;
  }
  const fluid = stateFluidName(api, targetState);
  if (fluid !== 'empty' && fluid !== 'water') return false;
  if (stateTag(api, world, targetState, 'minecraft:fire')) return false;
  if (stateCanBeReplaced(api, targetState)) return true;
  // DefaultSpreaderConfig.stateCanBeReplaced
  const tn = nameOf(api, targetState);
  if (isAir(api, targetState)) return true;
  if (tn === 'sculk_vein') return true;
  if (tn === 'water' && isWaterSource(api, targetState)) return true;
  return false;
}

function getVeinStateForPlacement(api, world, targetState, tx, ty, tz, face) {
  if (!isValidStateForPlacement(api, world, targetState, tx, ty, tz, face)) return null;
  let st;
  if (nameOf(api, targetState) === 'sculk_vein') {
    st = targetState;
  } else if (stateFluidName(api, targetState) === 'water' && waterFluidSource(api, targetState)) {
    st = api.stateWith('sculk_vein', { waterlogged: 'true' });
  } else {
    st = api.stateFor('sculk_vein');
  }
  return withFace(api, st, face, true);
}

function placeSpreadBlock(api, ctx, sp, targetState) {
  const st = getVeinStateForPlacement(api, ctx.world, targetState, sp.x, sp.y, sp.z, sp.face);
  if (st == null) return false;
  return setBlock(api, ctx, sp.x, sp.y, sp.z, st);
}

// MultifaceSpreader.spreadAll for SculkVeinSpreaderConfig.
// `types`: 0 = SAME_POSITION, 1 = SAME_PLANE, 2 = WRAP_AROUND.
function spreadAll(api, ctx, stateSnapshot, x, y, z, types) {
  const world = ctx.world;
  const otherValid = nameOf(api, stateSnapshot) !== 'sculk_vein';
  let placed = 0;
  for (let d = 0; d < 6; d++) {
    if (!(otherValid || hasFace(api, stateSnapshot, d))) continue;
    for (let s = 0; s < 6; s++) {
      if (DIR_AXIS[s] === DIR_AXIS[d]) continue;
      if (!(otherValid || hasFace(api, stateSnapshot, d))) continue;
      if (hasFace(api, stateSnapshot, s)) continue;
      let done = false;
      for (const type of types) {
        let sp;
        if (type === 0) {
          sp = { x, y, z, face: s };
        } else if (type === 1) {
          const sd = DIRS[s];
          sp = { x: x + sd[0], y: y + sd[1], z: z + sd[2], face: d };
        } else {
          const sd = DIRS[s], fd = DIRS[d];
          sp = { x: x + sd[0] + fd[0], y: y + sd[1] + fd[1], z: z + sd[2] + fd[2], face: s ^ 1 };
        }
        const targetState = world.stateAt(sp.x, sp.y, sp.z);
        if (veinSpreaderStateCanBeReplaced(api, world, x, y, z, sp.x, sp.y, sp.z, sp.face, targetState)
            && isValidStateForPlacement(api, world, targetState, sp.x, sp.y, sp.z, sp.face)) {
          if (placeSpreadBlock(api, ctx, sp, targetState)) placed++;
          done = true;
          break;
        }
      }
      if (done) continue;
    }
  }
  return placed > 0;
}

function regrow(api, ctx, x, y, z, state, facings) {
  let st = api.stateFor('sculk_vein');
  let any = false;
  for (const dirIdx of facings) {
    const d = DIRS[dirIdx];
    if (canAttachTo(api, ctx.world, dirIdx, x + d[0], y + d[1], z + d[2])) {
      st = withFace(api, st, dirIdx, true);
      any = true;
    }
  }
  if (!any) return false;
  if (stateFluidName(api, state) !== 'empty') st = api.withProperty(st, 'waterlogged', 'true');
  return setBlock(api, ctx, x, y, z, st);
}

function onDischarged(api, ctx, x, y, z) {
  const world = ctx.world;
  let st = world.stateAt(x, y, z);
  if (nameOf(api, st) !== 'sculk_vein') return;
  let out = st;
  for (let d = 0; d < 6; d++) {
    if (!hasFace(api, out, d)) continue;
    const dd = DIRS[d];
    if (nameOf(api, world.stateAt(x + dd[0], y + dd[1], z + dd[2])) === 'sculk') out = withFace(api, out, d, false);
  }
  if (!hasAnyFace(api, out)) {
    out = stateFluidName(api, st) === 'empty' ? api.stateFor('air') : api.stateFor('water');
  }
  setBlock(api, ctx, x, y, z, out);
}

function hasSubstrateAccess(api, world, state, x, y, z) {
  if (nameOf(api, state) !== 'sculk_vein') return false;
  for (let d = 0; d < 6; d++) {
    if (!hasFace(api, state, d)) continue;
    const dd = DIRS[d];
    if (stateTag(api, world, world.stateAt(x + dd[0], y + dd[1], z + dd[2]), 'minecraft:sculk_replaceable')) return true;
  }
  return false;
}

// ---- charge use -----------------------------------------------------------

function canPlaceGrowth(api, world, x, y, z) {
  const above = world.stateAt(x, y + 1, z);
  if (!(isAir(api, above) || nameOf(api, above) === 'water')) return false;
  let count = 0;
  for (let dz = -4; dz <= 4; dz++) {
    for (let dx = -4; dx <= 4; dx++) {
      for (let dy = 0; dy <= 2; dy++) {
        const st = world.stateAt(x + dx, y + dy, z + dz);
        if (stateTag(api, world, st, 'minecraft:sculk_growth_inhibitors')) {
          count++;
          if (count > 2) return false;
        }
      }
    }
  }
  return true;
}

function growthState(api, world, rng, x, y, z, isWorldGen) {
  let st;
  if (rng.nextInt(11) === 0) {
    st = api.stateWith('sculk_shrieker', {
      can_summon: isWorldGen ? 'true' : 'false', shrieking: 'false', waterlogged: 'false',
    });
  } else {
    st = api.stateWith('sculk_sensor', { power: '0', sculk_sensor_phase: 'inactive', waterlogged: 'false' });
  }
  let fluid = 'empty';
  try {
    fluid = api.fluidNameAt(world, x, y, z);
  } catch {
    fluid = 'empty';
  }
  if (fluid !== 'empty') st = api.withProperty(st, 'waterlogged', 'true');
  return st;
}

function decayPenalty(c, origin, charge) {
  const dx = c.x - origin.x, dy = c.y - origin.y, dz = c.z - origin.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const outer = f(f(dist) - NO_GROWTH_RADIUS);
  const g = f(outer * outer);
  const denom = f((24 - NO_GROWTH_RADIUS) * (24 - NO_GROWTH_RADIUS));
  const factor = Math.min(1, f(g / denom));
  return Math.max(1, Math.trunc(f(f(f(charge) * factor) * 0.5)));
}

function sculkBlockUseCharge(api, ctx, c, origin, rng) {
  const world = ctx.world;
  const charge = c.charge;
  if (charge !== 0 && rng.nextInt(CHARGE_DECAY_RATE) === 0) {
    const dx = c.x - origin.x, dy = c.y - origin.y, dz = c.z - origin.z;
    const close = dx * dx + dy * dy + dz * dz < 1;
    if (!close && canPlaceGrowth(api, world, c.x, c.y, c.z)) {
      const cost = GROWTH_SPAWN_COST;
      if (rng.nextInt(cost) < charge) {
        const gy = c.y + 1;
        const gs = growthState(api, world, rng, c.x, gy, c.z, true);
        setBlock(api, ctx, c.x, gy, c.z, gs);
      }
      return Math.max(0, charge - cost);
    }
    if (rng.nextInt(ADDITIONAL_DECAY_RATE) === 0) {
      if (close) return charge - 1;
      return charge - decayPenalty(c, origin, charge);
    }
  }
  return charge;
}

function attemptPlaceSculk(api, ctx, x, y, z, rng) {
  const world = ctx.world;
  const state = world.stateAt(x, y, z);
  if (nameOf(api, state) !== 'sculk_vein') return false;
  const order = [0, 1, 2, 3, 4, 5];
  for (let i = order.length; i > 1; i--) {
    const j = rng.nextInt(i);
    const t = order[i - 1]; order[i - 1] = order[j]; order[j] = t;
  }
  for (const dirIdx of order) {
    if (!hasFace(api, state, dirIdx)) continue;
    const d = DIRS[dirIdx];
    const nx = x + d[0], ny = y + d[1], nz = z + d[2];
    const nst = world.stateAt(nx, ny, nz);
    if (!stateTag(api, world, nst, 'minecraft:sculk_replaceable_world_gen')) continue;
    setBlock(api, ctx, nx, ny, nz, api.stateFor('sculk'));
    spreadAll(api, ctx, api.stateFor('sculk'), nx, ny, nz, [0, 1, 2]);
    const opposite = dirIdx ^ 1;
    for (let vd = 0; vd < 6; vd++) {
      if (vd === opposite) continue;
      const vdir = DIRS[vd];
      const vx = nx + vdir[0], vy = ny + vdir[1], vz = nz + vdir[2];
      if (nameOf(api, world.stateAt(vx, vy, vz)) === 'sculk_vein') onDischarged(api, ctx, vx, vy, vz);
    }
    return true;
  }
  return false;
}

function veinUseCharge(api, ctx, c, rng, spreadVeins) {
  if (spreadVeins && attemptPlaceSculk(api, ctx, c.x, c.y, c.z, rng)) return c.charge - 1;
  if (rng.nextInt(CHARGE_DECAY_RATE) === 0) return Math.floor(f(f(c.charge) * 0.5));
  return c.charge;
}

// ---- movement -------------------------------------------------------------

function isUnobstructed(api, world, x, y, z, dirIdx) {
  const d = DIRS[dirIdx];
  return !isSolid(api, world.stateAt(x + d[0], y + d[1], z + d[2]));
}

function isMovementUnobstructed(api, world, ox, oy, oz, cx, cy, cz) {
  if (Math.abs(ox - cx) + Math.abs(oy - cy) + Math.abs(oz - cz) === 1) return true;
  const dx = cx - ox, dy = cy - oy, dz = cz - oz;
  const dirX = dx < 0 ? 4 : 5; // WEST : EAST
  const dirY = dy < 0 ? 0 : 1; // DOWN : UP
  const dirZ = dz < 0 ? 2 : 3; // NORTH : SOUTH
  if (dx === 0) return isUnobstructed(api, world, ox, oy, oz, dirY) || isUnobstructed(api, world, ox, oy, oz, dirZ);
  if (dy === 0) return isUnobstructed(api, world, ox, oy, oz, dirX) || isUnobstructed(api, world, ox, oy, oz, dirZ);
  return isUnobstructed(api, world, ox, oy, oz, dirX) || isUnobstructed(api, world, ox, oy, oz, dirY);
}

function getValidMovementPos(api, world, c, origin, rng) {
  const order = SCULK_NON_CORNER.slice();
  // Util.shuffle: for (i = size; i > 1; i--) swap(i - 1, nextInt(i))
  for (let i = order.length; i > 1; i--) {
    const j = rng.nextInt(i);
    const t = order[i - 1]; order[i - 1] = order[j]; order[j] = t;
  }
  let bx = origin.x, by = origin.y, bz = origin.z;
  for (const off of order) {
    const nx = origin.x + off[0], ny = origin.y + off[1], nz = origin.z + off[2];
    const ddx = c.x - nx, ddz = c.z - nz;
    if (ddx * ddx + ddz * ddz > MAX_CURSOR_DISTANCE) continue; // canMoveToPos
    const nst = world.stateAt(nx, ny, nz);
    if (!isSculkBehaviour(api, nst)) continue;
    if (!isMovementUnobstructed(api, world, origin.x, origin.y, origin.z, nx, ny, nz)) continue;
    bx = nx; by = ny; bz = nz;
    if (hasSubstrateAccess(api, world, nst, nx, ny, nz)) break;
  }
  if (bx === origin.x && by === origin.y && bz === origin.z) return null;
  return { x: bx, y: by, z: bz };
}

// ---- ChargeCursor.update --------------------------------------------------

function updateCursor(api, ctx, c, origin, rng, spreadVeins) {
  const world = ctx.world;
  if (c.charge <= 0) return; // shouldUpdate (isWorldGeneration)
  if (c.updateDelay > 0) { c.updateDelay -= 1; return; }
  let state = world.stateAt(c.x, c.y, c.z);
  let sn = nameOf(api, state);
  let behaviour = sn === 'sculk' ? 1 : (sn === 'sculk_vein' ? 2 : 0); // 1 SculkBlock, 2 SculkVeinBlock, 0 DEFAULT
  if (spreadVeins) {
    let spread = false;
    if (behaviour !== 0) {
      spread = spreadAll(api, ctx, world.stateAt(c.x, c.y, c.z), c.x, c.y, c.z, [0, 1, 2]);
    } else if (c.facings == null) {
      // SculkBehaviour.DEFAULT with null facings: sameSpaceSpreader (SAME_POSITION only)
      spread = spreadAll(api, ctx, world.stateAt(c.x, c.y, c.z), c.x, c.y, c.z, [0]);
    } else if (c.facings.length > 0 && (isAir(api, state) || stateFluidName(api, state) === 'water')) {
      spread = regrow(api, ctx, c.x, c.y, c.z, state, c.facings);
    } else {
      spread = spreadAll(api, ctx, world.stateAt(c.x, c.y, c.z), c.x, c.y, c.z, [0, 1, 2]);
    }
    if (spread && behaviour !== 1) { // SculkBlock.canChangeBlockStateOnSpread() is false
      state = world.stateAt(c.x, c.y, c.z);
      sn = nameOf(api, state);
      behaviour = sn === 'sculk' ? 1 : (sn === 'sculk_vein' ? 2 : 0);
    }
  }
  if (behaviour === 1) c.charge = sculkBlockUseCharge(api, ctx, c, origin, rng);
  else if (behaviour === 2) c.charge = veinUseCharge(api, ctx, c, rng, spreadVeins);
  else c.charge = c.decayDelay > 0 ? c.charge : 0; // SculkBehaviour.DEFAULT.attemptUseCharge
  if (c.charge <= 0) {
    if (behaviour === 2) onDischarged(api, ctx, c.x, c.y, c.z);
    return;
  }
  const moved = getValidMovementPos(api, world, c, origin, rng);
  if (moved) {
    if (behaviour === 2) onDischarged(api, ctx, c.x, c.y, c.z);
    c.x = moved.x; c.y = moved.y; c.z = moved.z;
    state = world.stateAt(c.x, c.y, c.z);
    const nn = nameOf(api, state);
    if (nn === 'sculk' || nn === 'sculk_vein') c.facings = availableFaces(api, state);
    c.decayDelay = 1; // SculkBehaviour.updateDecayDelay default
    c.updateDelay = 1; // SculkBehaviour.getSculkSpreadDelay default
  } else {
    // isWorldGeneration: discharge and drop the cursor
    if (behaviour === 2) onDischarged(api, ctx, c.x, c.y, c.z);
    c.charge = 0;
  }
}

// ---- SculkPatchFeature ----------------------------------------------------

function canSpreadFrom(api, world, x, y, z) {
  const state = world.stateAt(x, y, z);
  if (isSculkBehaviour(api, state)) return true;
  const sn = nameOf(api, state);
  if (!(isAir(api, state) || (sn === 'water' && isWaterSource(api, state)))) return false;
  for (let d = 0; d < 6; d++) {
    const dd = DIRS[d];
    if (isSolid(api, world.stateAt(x + dd[0], y + dd[1], z + dd[2]))) return true;
  }
  return false;
}

export function makeSculkPatch263(config, api) {
  const chargeCount = config.charge_count | 0;
  const amountPerCharge = config.amount_per_charge | 0;
  const spreadAttempts = config.spread_attempts | 0;
  const growthRounds = config.growth_rounds | 0;
  const spreadRounds = config.spread_rounds | 0;
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      if (!canSpreadFrom(api, world, origin.x, origin.y, origin.z)) return false;
      let cursors = [];
      const addCursors = (charge) => {
        let rem = charge;
        while (rem > 0) {
          const cur = Math.min(rem, MAX_CHARGE);
          if (cursors.length < MAX_CURSORS) {
            cursors.push({
              x: origin.x, y: origin.y, z: origin.z, charge: cur,
              decayDelay: 1, updateDelay: 0, facings: null,
            });
          }
          rem -= cur;
        }
      };
      const totalRounds = spreadRounds + growthRounds;
      for (let round = 0; round < totalRounds; round++) {
        for (let i = 0; i < chargeCount; i++) addCursors(amountPerCharge);
        const spreadVeins = round < spreadRounds;
        for (let a = 0; a < spreadAttempts; a++) {
          if (!cursors.length) continue;
          const next = [];
          for (const c of cursors) {
            if (Math.max(Math.abs(c.x - origin.x), Math.abs(c.y - origin.y), Math.abs(c.z - origin.z)) > 1024) continue;
            updateCursor(api, ctx, c, origin, rng, spreadVeins);
            if (c.charge > 0) next.push(c);
          }
          cursors = next;
        }
        cursors = []; // SculkSpreader.clear() at the end of every round
      }
      return true;
    },
  };
}
