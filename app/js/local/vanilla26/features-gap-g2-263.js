// Gap features group 2 (JS fallback): overlay, pillars, patchy square, root
// system, sculk patch, neighbor spread, stepped columns, speleothems.
import { makeSculkPatch263 } from './sculk-patch263.js';

const f = Math.fround;
const DIRS_ALL = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]; // D,U,N,S,W,E
const DIRS_HORIZ = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]]; // N,E,S,W

function strip(id) { return String(id).replace(/^minecraft:/, ''); }
function blockName(api, state) { return api.blockForState(state)?.name || ''; }
function isAirState(api, state) { return api.isAir(state); }
function isWaterBlock(api, state) { return blockName(api, state) === 'water'; }
function isLavaBlock(api, state) { return blockName(api, state) === 'lava'; }
function isEmptyOrWater(api, state) { return isAirState(api, state) || isWaterBlock(api, state); }
function isNeitherEmptyNorWater(api, state) { return !isEmptyOrWater(api, state); }
function isWaterFluidWorld(api, world, x, y, z) { return api.fluidNameAt(world, x, y, z) === 'water'; }

function stateNameMatches(api, state, name) { return blockName(api, state) === strip(name); }
function tagNorm(tag) {
  tag = String(tag).replace(/^#/, '');
  return tag.includes(':') ? tag : 'minecraft:' + tag;
}
function specMatches(api, world, state, spec) {
  if (typeof spec === 'string') {
    if (spec.startsWith('#')) return api.stateTag(state, world, tagNorm(spec));
    return stateNameMatches(api, state, spec);
  }
  if (Array.isArray(spec)) return spec.some((s) => specMatches(api, world, state, s));
  return false;
}
function configState(api, field, fallback) {
  if (typeof field === 'string') return api.stateFor(strip(field));
  return fallback;
}

function anchorValue(a, minY, height, seaLevel) {
  if (typeof a === 'number') return a | 0;
  if (a && typeof a === 'object') {
    if ('absolute' in a) return a.absolute | 0;
    if ('above_bottom' in a) return minY + (a.above_bottom | 0);
    if ('below_top' in a) return minY + height - 1 - (a.below_top | 0);
    if ('relative_to_sea_level' in a) return seaLevel + (a.relative_to_sea_level | 0);
  }
  return 0;
}

// Local predicate wrapper: handles height_range and combinators, delegates
// leaf predicates to the shared 26.3 predicate evaluator.
function predTest(api, ctx, pred, pos) {
  if (!pred) return true;
  const off = pred.offset || [0, 0, 0];
  const x = pos.x + (off[0] | 0), y = pos.y + (off[1] | 0), z = pos.z + (off[2] | 0);
  switch (pred.type) {
    case 'minecraft:height_range': {
      const minY = ctx.minY, h = ctx.height, sea = ctx.seaLevel;
      const mn = pred.min_inclusive == null ? -2147483648 : anchorValue(pred.min_inclusive, minY, h, sea);
      const mx = pred.max_inclusive == null ? 2147483647 : anchorValue(pred.max_inclusive, minY, h, sea);
      return y >= mn && y <= mx;
    }
    case 'minecraft:all_of': return (pred.predicates || []).every((p) => predTest(api, ctx, p, pos));
    case 'minecraft:any_of': return (pred.predicates || []).some((p) => predTest(api, ctx, p, pos));
    case 'minecraft:not': return !predTest(api, ctx, pred.predicate, pos);
    default: return api.testPredicate(pred, ctx.world, pos);
  }
}

function sampleFloat(provider, rng) {
  if (provider == null) return 0;
  if (typeof provider === 'number') return f(provider);
  switch (provider.type) {
    case 'minecraft:uniform': {
      const min = f(provider.min_inclusive ?? 0);
      const max = f(provider.max_exclusive ?? 0);
      return f(f(f(rng.nextFloat()) * f(max - min)) + min);
    }
    case 'minecraft:clamped_normal': {
      const mean = f(provider.mean ?? 0);
      const dev = f(provider.deviation ?? 1);
      const min = f(provider.min ?? 0);
      const max = f(provider.max ?? 0);
      const v = f(mean + f(nextGaussian(rng) * dev));
      return v < min ? min : v > max ? max : v;
    }
    case 'minecraft:constant': return f(provider.value ?? 0);
    case 'minecraft:trapezoid': {
      const min = f(provider.min ?? 0), max = f(provider.max ?? 0);
      const plateau = f(provider.plateau ?? 0);
      const range = f(max - min);
      if (plateau >= range) return f(min + f(rng.nextFloat() * range));
      const pstart = f(f(range - plateau) / 2);
      const pend = f(range - pstart);
      const a = f(min + f(f(rng.nextFloat()) * pend));
      const b = f(f(rng.nextFloat()) * pstart);
      return f(a + b);
    }
    default: return 0;
  }
}

function nextGaussian(rng) {
  if (rng._g2Valid) { rng._g2Valid = false; return rng._g2; }
  for (;;) {
    const d = 2 * rng.nextDouble() - 1;
    const e = 2 * rng.nextDouble() - 1;
    const s = d * d + e * e;
    if (s < 1 && s !== 0) {
      const g = Math.sqrt(-2 * Math.log(s) / s);
      rng._g2 = e * g;
      rng._g2Valid = true;
      return d * g;
    }
  }
}
function resetGaussian(rng) { rng._g2Valid = false; rng._g2 = 0; }

function clampMapF(value, fromMin, fromMax, toMin, toMax) {
  let t = f(f(value - fromMin) / f(fromMax - fromMin));
  if (t < 0) t = 0; else if (t > 1) t = 1;
  return f(f(t * f(toMax - toMin)) + toMin);
}

function nextIntBetween(rng, min, max) { return min + rng.nextInt(max - min + 1); }

function setBlock(api, ctx, x, y, z, state) {
  if (!ctx.world.ensureCanWrite(x, y, z)) return false;
  if (!ctx.world.setState(x, y, z, state)) return false;
  if (ctx.onPlace) ctx.onPlace(ctx.featureId, x, y, z, state, null, ctx.decorChunk);
  return true;
}

// ---- shared speleothem helpers -----------------------------------------

function pointedState(api, pointedName, thickness, dir, waterlogged) {
  return api.stateWith(pointedName, {
    thickness,
    vertical_direction: dir > 0 ? 'up' : 'down',
    waterlogged: waterlogged ? 'true' : 'false',
  });
}

function isBaseState(api, world, state, baseName, replaceable) {
  return stateNameMatches(api, state, baseName) || specMatches(api, world, state, replaceable);
}

function placeBaseIfPossible(api, ctx, x, y, z, baseState, replaceable) {
  if (!ctx.world.ensureCanWrite(x, y, z)) return false;
  if (!specMatches(api, ctx.world, ctx.world.stateAt(x, y, z), replaceable)) return false;
  return setBlock(api, ctx, x, y, z, baseState);
}

function growSpeleothem(api, ctx, x, y, z, dir, height, merged, baseName, baseState, pointedName, pointedDefault, replaceable) {
  const baseY = y - dir;
  if (!isBaseState(api, ctx.world, ctx.world.stateAt(x, baseY, z), baseName, replaceable)) return;
  let py = y;
  for (let remaining = height; remaining >= 1; remaining--) {
    const isBaseCol = remaining === height;
    let thickness;
    if (remaining === 2) thickness = 'frustum';
    else if (remaining === 1) thickness = merged ? 'tip_merge' : 'tip';
    else if (isBaseCol) thickness = 'base';
    else thickness = 'middle';
    const wl = isWaterFluidWorld(api, ctx.world, x, py, z);
    setBlock(api, ctx, x, py, z, pointedState(api, pointedName, thickness, dir, wl));
    py += dir;
  }
}

function scanColumn(api, world, x, y, z, range, insideFn, edgeFn) {
  if (!insideFn(world.stateAt(x, y, z))) return null;
  const scan = (step) => {
    let cy = y;
    let i = 1;
    while (i < range && insideFn(world.stateAt(x, cy, z))) { cy += step; i++; }
    return edgeFn(world.stateAt(x, cy, z)) ? cy : null;
  };
  return { ceiling: scan(1), floor: scan(-1) };
}

// ---- overlay ------------------------------------------------------------
function makeOverlay(config, api) {
  return {
    place(ctx, rng, origin) {
      let any = false;
      for (const ref of config.features || []) {
        if (api.placeRef(ctx, rng, origin, ref)) any = true;
      }
      return any;
    },
  };
}

// ---- single_block_pillar -----------------------------------------------
function makeSingleBlockPillar(config, api) {
  const dir = config.direction === 'down' ? -1 : 1;
  const chance = config.chance_to_continue == null ? 1 : f(config.chance_to_continue);
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      let x = origin.x, y = origin.y, z = origin.z;
      const canReplace = config.can_replace || { type: 'minecraft:true' };
      while (predTest(api, ctx, canReplace, { x, y, z })
        && rng.nextFloat() < chance
        && y >= world.minY && y < world.minY + world.height) {
        const st = api.stateFromProvider(config.block, world, rng, { x, y, z });
        if (st != null) setBlock(api, ctx, x, y, z, st);
        y += dir;
      }
      y -= dir;
      if (config.cap_feature) api.placeRef(ctx, rng, { x, y, z }, config.cap_feature);
      return true;
    },
  };
}

// ---- projected_random_patchy_square ------------------------------------
function makeProjectedPatchySquare(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const size = api.sampleInt(config.size, rng);
      const bound = size * size + 1;
      for (let dx = -size; dx <= size; dx++) {
        for (let dz = -size; dz <= size; dz++) {
          const probability = Math.abs(dx) * Math.abs(dz);
          if (rng.nextInt(bound) < bound - probability) {
            let bx = origin.x + dx, by = origin.y, bz = origin.z + dz;
            let drop = config.max_projection_height | 0;
            while (predTest(api, ctx, config.project_through, { x: bx, y: by - 1, z: bz })) {
              by -= 1;
              drop -= 1;
              if (drop <= 0) break;
            }
            const st = api.stateFromProvider(config.block, world, rng, { x: bx, y: by, z: bz });
            if (st != null) setBlock(api, ctx, bx, by, bz, st);
          }
        }
      }
      return true;
    },
  };
}

// ---- root_system --------------------------------------------------------
function makeRootSystem(config, api) {
  const reqSpace = config.required_vertical_space_for_tree | 0;
  const levelDist = config.level_test_distance | 0;
  const maxDev = config.max_level_deviation | 0;
  const rootRadius = Math.max(1, config.root_radius | 0);
  const rootAttempts = config.root_placement_attempts | 0;
  const rootMaxH = config.root_column_max_height | 0;
  const hangRadius = Math.max(1, config.hanging_root_radius | 0);
  const hangSpan = Math.max(1, config.hanging_roots_vertical_span | 0);
  const hangAttempts = config.hanging_root_placement_attempts | 0;
  const allowedWater = config.allowed_vertical_water_for_tree | 0;
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      if (!api.isAir(world.stateAt(origin.x, origin.y, origin.z))) return false;
      const placeDirtColumn = (targetY) => {
        for (let y = origin.y; y < targetY; y++) {
          for (let a = 0; a < rootAttempts; a++) {
            const dx = rng.nextInt(rootRadius) - rng.nextInt(rootRadius);
            const dz = rng.nextInt(rootRadius) - rng.nextInt(rootRadius);
            const px = origin.x + dx, pz = origin.z + dz;
            const st = world.stateAt(px, y, pz);
            if (specMatches(api, world, st, config.root_replaceable)) {
              const rs = api.stateFromProvider(config.root_state_provider, world, rng, { x: px, y, z: pz });
              if (rs != null) setBlock(api, ctx, px, y, pz, rs);
            }
          }
        }
      };
      const dirtAndTree = () => {
        let wx = origin.x, wy = origin.y, wz = origin.z;
        for (let y = 0; y < rootMaxH; y++) {
          wy += 1;
          const surface = world.heightAt(wx, wz, 'WORLD_SURFACE');
          if (surface < wy) return false;
          let okPos = predTest(api, ctx, config.allowed_tree_position, { x: wx, y: wy, z: wz });
          if (okPos) {
            for (let i = 1; i <= reqSpace; i++) {
              const st = world.stateAt(wx, wy + i, wz);
              const allowed = api.isAir(st) || (i < allowedWater && isWaterBlock(api, st));
              if (!allowed) { okPos = false; break; }
            }
          }
          if (okPos && levelDist > 0) {
            for (const [dx, dz] of [[0, 1], [-1, 0], [0, -1], [1, 0]]) { // S,W,N,E
              const cx = wx + dx * levelDist, cz = wz + dz * levelDist;
              const below = world.stateAt(cx, wy - maxDev, cz);
              const above = world.stateAt(cx, wy + maxDev, cz);
              if (api.isAir(below) || !api.isAir(above)) { okPos = false; break; }
            }
          }
          if (okPos) {
            const below = world.stateAt(wx, wy - 1, wz);
            if (isLavaBlock(api, below) || !api.isSolidBlock(below)) return false;
            if (api.placeRef(ctx, rng, { x: wx, y: wy, z: wz }, config.feature)) {
              placeDirtColumn(origin.y + y);
              return true;
            }
          }
        }
        return false;
      };
      if (dirtAndTree()) {
        for (let a = 0; a < hangAttempts; a++) {
          const dx = rng.nextInt(hangRadius) - rng.nextInt(hangRadius);
          const dy = rng.nextInt(hangSpan) - rng.nextInt(hangSpan);
          const dz = rng.nextInt(hangRadius) - rng.nextInt(hangRadius);
          const px = origin.x + dx, py = origin.y + dy, pz = origin.z + dz;
          if (!api.isAir(world.stateAt(px, py, pz))) continue;
          const above = world.stateAt(px, py + 1, pz);
          if (api.isSolidBlock(above)) {
            const hs = api.stateFromProvider(config.hanging_root_state_provider, world, rng, { x: px, y: py, z: pz });
            if (hs != null) setBlock(api, ctx, px, py, pz, hs);
          }
        }
      }
      return true;
    },
  };
}

// ---- random_neighbor_spread --------------------------------------------
function makeRandomNeighborSpread(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const os = api.stateFromProvider(config.block, world, rng, origin);
      if (os != null) setBlock(api, ctx, origin.x, origin.y, origin.z, os);
      const attempts = api.sampleInt(config.attempts, rng);
      for (let a = 0; a < attempts; a++) {
        const dx = api.sampleInt(config.xz_offset, rng);
        const dy = api.sampleInt(config.y_offset, rng);
        const dz = api.sampleInt(config.xz_offset, rng);
        const px = origin.x + dx, py = origin.y + dy, pz = origin.z + dz;
        if (!predTest(api, ctx, config.can_replace, { x: px, y: py, z: pz })) continue;
        let neighbours = 0;
        for (const d of DIRS_ALL) {
          const ns = world.stateAt(px + d[0], py + d[1], pz + d[2]);
          if (specMatches(api, world, ns, config.accepted_neighbors)) {
            neighbours++;
            if (neighbours > 1) break;
          }
        }
        if (neighbours === 1) {
          const st = api.stateFromProvider(config.block, world, rng, { x: px, y: py, z: pz });
          if (st != null) setBlock(api, ctx, px, py, pz, st);
        }
      }
      return true;
    },
  };
}

// ---- stepped_column_cluster --------------------------------------------
function makeSteppedColumnCluster(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const cannotSpec = config.cannot_place_on;
      const canPlaceAt = (x, y, z) => {
        const p = { x, y, z };
        if (!predTest(api, ctx, config.can_replace, p)) return false;
        const below = world.stateAt(x, y - 1, z);
        return !api.isAir(below) && !specMatches(api, world, below, cannotSpec);
      };
      if (!canPlaceAt(origin.x, origin.y, origin.z)) return false;
      const columnHeight = api.sampleInt(config.height, rng);
      const clusterReach = Math.min(columnHeight, api.sampleInt(config.cluster_reach, rng));
      const count = api.sampleInt(config.column_count, rng);
      let placed = false;
      const width = 2 * clusterReach + 1;
      const depth = 2 * clusterReach + 1;
      const findSurface = (x, y, z, limit) => {
        let cy = y, lim = limit;
        while (cy > world.minY + 1 && lim > 0) {
          lim--;
          if (canPlaceAt(x, cy, z)) return { x, y: cy, z };
          cy--;
        }
        return null;
      };
      const findAir = (x, y, z, limit) => {
        let cy = y, lim = limit;
        const maxY = world.minY + world.height - 1;
        while (cy <= maxY && lim > 0) {
          lim--;
          const st = world.stateAt(x, cy, z);
          if (specMatches(api, world, st, cannotSpec)) return null;
          if (api.isAir(st)) return { x, y: cy, z };
          cy++;
        }
        return null;
      };
      const placeColumn = (ox, oy, oz, colHeight, reach) => {
        let any = false;
        for (let z = oz - reach; z <= oz + reach; z++) {
          for (let x = ox - reach; x <= ox + reach; x++) {
            const stepLimit = Math.abs(x - ox) + Math.abs(z - oz);
            let col;
            if (predTest(api, ctx, config.can_replace, { x, y: oy, z })) col = findSurface(x, oy, z, stepLimit);
            else col = findAir(x, oy, z, stepLimit);
            if (!col) continue;
            let blocksY = colHeight - ((stepLimit / 2) | 0);
            let cursor = { ...col };
            while (blocksY >= 0) {
              if (predTest(api, ctx, config.can_replace, cursor)) {
                const st = api.stateFromProvider(config.block, world, rng, cursor);
                if (st != null) setBlock(api, ctx, cursor.x, cursor.y, cursor.z, st);
                cursor.y += 1;
                any = true;
              } else {
                if (!predTest(api, ctx, config.continue_through, cursor)) break;
                cursor.y += 1;
              }
              blocksY--;
            }
          }
        }
        return any;
      };
      for (let i = 0; i < count; i++) {
        const rx = rng.nextInt(width);
        rng.nextInt(1);
        const rz = rng.nextInt(depth);
        const px = origin.x - clusterReach + rx;
        const py = origin.y;
        const pz = origin.z - clusterReach + rz;
        const blocksToPlaceY = columnHeight - Math.abs(px - origin.x) - Math.abs(pz - origin.z);
        if (blocksToPlaceY >= 0) {
          const reach = api.sampleInt(config.column_reach, rng);
          if (placeColumn(px, py, pz, blocksToPlaceY, reach)) placed = true;
        }
      }
      return placed;
    },
  };
}

// ---- speleothem (single) ------------------------------------------------
function makeSpeleothem(config, api) {
  const baseName = strip(config.base_block || 'minecraft:dripstone_block');
  const pointedName = strip(config.pointed_block || 'minecraft:pointed_dripstone');
  const replaceable = config.replaceable_blocks || '#minecraft:dripstone_replaceable_blocks';
  const chanceTaller = f(config.chance_of_taller_generation ?? 0.2);
  const chanceDir = f(config.chance_of_directional_spread ?? 0.7);
  const chanceR2 = f(config.chance_of_spread_radius2 ?? 0.5);
  const chanceR3 = f(config.chance_of_spread_radius3 ?? 0.5);
  const dirsAll = DIRS_ALL;
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const baseState = api.stateFor(baseName);
      const pointedDefault = api.stateFor(pointedName);
      const isBase = (st) => isBaseState(api, world, st, baseName, replaceable);
      const canAbove = isBase(world.stateAt(origin.x, origin.y + 1, origin.z));
      const canBelow = isBase(world.stateAt(origin.x, origin.y - 1, origin.z));
      let dir = 0;
      if (canAbove && canBelow) dir = rng.nextBoolean() ? -1 : 1;
      else if (canAbove) dir = -1;
      else if (canBelow) dir = 1;
      else return false;
      const rootY = origin.y - dir;
      placeBaseIfPossible(api, ctx, origin.x, rootY, origin.z, baseState, replaceable);
      for (const d of DIRS_HORIZ) {
        if (rng.nextFloat() > chanceDir) continue;
        const p1 = { x: origin.x + d[0], y: rootY, z: origin.z + d[2] };
        placeBaseIfPossible(api, ctx, p1.x, p1.y, p1.z, baseState, replaceable);
        if (rng.nextFloat() > chanceR2) continue;
        const d2 = dirsAll[rng.nextInt(6)];
        const p2 = { x: p1.x + d2[0], y: rootY + d2[1], z: p1.z + d2[2] };
        placeBaseIfPossible(api, ctx, p2.x, p2.y, p2.z, baseState, replaceable);
        if (rng.nextFloat() > chanceR3) continue;
        const d3 = dirsAll[rng.nextInt(6)];
        const p3 = { x: p2.x + d3[0], y: p2.y + d3[1], z: p2.z + d3[2] };
        placeBaseIfPossible(api, ctx, p3.x, p3.y, p3.z, baseState, replaceable);
      }
      const aboveOrigin = world.stateAt(origin.x, origin.y + dir, origin.z);
      const height = (rng.nextFloat() < chanceTaller && isEmptyOrWater(api, aboveOrigin)) ? 2 : 1;
      growSpeleothem(api, ctx, origin.x, origin.y, origin.z, dir, height, false, baseName, baseState, pointedName, pointedDefault, replaceable);
      return true;
    },
  };
}

// ---- speleothem_cluster -------------------------------------------------
function makeSpeleothemCluster(config, api) {
  const baseName = strip(config.base_block || 'minecraft:dripstone_block');
  const pointedName = strip(config.pointed_block || 'minecraft:pointed_dripstone');
  const replaceable = config.replaceable_blocks || '#minecraft:dripstone_replaceable_blocks';
  const searchRange = config.floor_to_ceiling_search_range | 0;
  const maxDiff = config.max_stalagmite_stalactite_height_diff | 0;
  const heightDev = f(config.height_deviation | 0);
  const chanceMax = f(config.chance_of_speleothem_at_max_distance_from_center);
  const maxEdgeDist = config.max_distance_from_edge_affecting_chance_of_speleothem | 0;
  const maxCenterDist = config.max_distance_from_center_affecting_height_bias | 0;
  return {
    place(ctx, rng, origin) {
      resetGaussian(rng);
      const world = ctx.world;
      const baseState = api.stateFor(baseName);
      const pointedDefault = api.stateFor(pointedName);
      const inside = (st) => isEmptyOrWater(api, st);
      const edge = (st) => isNeitherEmptyNorWater(api, st);
      const isBase = (st) => isBaseState(api, world, st, baseName, replaceable);
      const isReplaceable = (st) => specMatches(api, world, st, replaceable);
      if (!inside(world.stateAt(origin.x, origin.y, origin.z))) return false;
      const height = api.sampleInt(config.height, rng);
      const wetness = sampleFloat(config.wetness, rng);
      const density = sampleFloat(config.density, rng);
      const xRadius = api.sampleInt(config.radius, rng);
      const zRadius = api.sampleInt(config.radius, rng);
      const getChance = (dx, dz) => {
        const xe = xRadius - Math.abs(dx);
        const ze = zRadius - Math.abs(dz);
        const distEdge = Math.min(xe, ze);
        return clampMapF(f(distEdge), 0, maxEdgeDist, chanceMax, 1.0);
      };
      const canPlacePool = (x, y, z) => {
        const st = world.stateAt(x, y, z);
        const bn = blockName(api, st);
        if (bn === 'water' || bn === baseName || bn === pointedName) return false;
        if (isWaterFluidWorld(api, world, x, y + 1, z)) return false;
        for (const d of DIRS_HORIZ) {
          const ns = world.stateAt(x + d[0], y, z + d[2]);
          if (!(api.stateTag(ns, world, 'minecraft:base_stone_overworld') || isWaterFluidWorld(api, world, x + d[0], y, z + d[2]))) return false;
        }
        const down = world.stateAt(x, y - 1, z);
        return api.stateTag(down, world, 'minecraft:base_stone_overworld') || isWaterFluidWorld(api, world, x, y - 1, z);
      };
      const replaceBaseColumn = (x, y, z, count, dir) => {
        let py = y;
        for (let i = 0; i < count; i++) {
          if (!specMatches(api, world, world.stateAt(x, py, z), replaceable)) return;
          setBlock(api, ctx, x, py, z, baseState);
          py += dir;
        }
      };
      const getSpeleoHeight = (dx, dz, dens, maxH) => {
        if (rng.nextFloat() > dens) return 0;
        const distCenter = Math.abs(dx) + Math.abs(dz);
        const mean = clampMapF(f(distCenter), 0, f(maxCenterDist), f(f(maxH) / 2), 0);
        return Math.trunc(sampleFloat({ type: 'minecraft:clamped_normal', mean, deviation: heightDev, min: 0, max: f(maxH) }, rng));
      };
      const getAvailable = (x, y, z, dir, desired) => {
        let py = y, avail = 0;
        while (avail < desired && inside(world.stateAt(x, py, z))) {
          avail++;
          py += dir;
        }
        return avail;
      };
      const placeColumn = (px, py, pz, dx, dz, chanceWater, chanceStal, clusterHeight, dens) => {
        const scanned = scanColumn(api, world, px, py, pz, searchRange, inside, edge);
        if (!scanned) return;
        const ceiling = scanned.ceiling;
        let floor = scanned.floor;
        if (ceiling == null && floor == null) return;
        const wantPool = rng.nextFloat() < chanceWater;
        if (floor != null && wantPool && canPlacePool(px, floor, pz)) {
          setBlock(api, ctx, px, floor, pz, api.stateFor('water'));
          floor = floor - 1;
        }
        const colHeight = (ceiling != null && floor != null) ? ceiling - floor - 1 : null;
        const wantStalactite = rng.nextDouble() < chanceStal;
        let stalactiteHeight = 0;
        if (ceiling != null && wantStalactite && blockName(api, world.stateAt(px, ceiling, pz)) !== 'lava') {
          const thickness = api.sampleInt(config.speleothem_block_layer_thickness, rng);
          replaceBaseColumn(px, ceiling, pz, thickness, 1);
          const maxH = (ceiling != null && floor != null) ? Math.min(clusterHeight, ceiling - floor) : clusterHeight;
          stalactiteHeight = getSpeleoHeight(dx, dz, dens, maxH);
        }
        const wantStalagmite = rng.nextDouble() < chanceStal;
        let stalagmiteHeight = 0;
        if (floor != null && wantStalagmite && blockName(api, world.stateAt(px, floor, pz)) !== 'lava') {
          const thickness = api.sampleInt(config.speleothem_block_layer_thickness, rng);
          replaceBaseColumn(px, floor, pz, thickness, -1);
          if (ceiling != null) {
            stalagmiteHeight = Math.max(0, stalactiteHeight + nextIntBetween(rng, -maxDiff, maxDiff));
          } else {
            stalagmiteHeight = getSpeleoHeight(dx, dz, dens, clusterHeight);
          }
        }
        let actualStalactite = stalactiteHeight;
        let actualStalagmite = stalagmiteHeight;
        if (ceiling != null && floor != null && ceiling - stalactiteHeight <= floor + stalagmiteHeight) {
          const lowest = Math.max(ceiling - stalactiteHeight, floor + 1);
          const highest = Math.min(floor + stalagmiteHeight, ceiling - 1);
          const actualBottom = nextIntBetween(rng, lowest, highest + 1);
          const actualTop = actualBottom - 1;
          actualStalactite = ceiling - actualBottom;
          actualStalagmite = actualTop - floor;
        }
        if (ceiling != null) actualStalactite = getAvailable(px, ceiling - 1, pz, -1, actualStalactite);
        if (floor != null) actualStalagmite = getAvailable(px, floor + 1, pz, 1, actualStalagmite);
        const mergeTips = rng.nextBoolean() && actualStalactite > 0 && actualStalagmite > 0 && colHeight === actualStalactite + actualStalagmite;
        if (ceiling != null) growSpeleothem(api, ctx, px, ceiling - 1, pz, -1, actualStalactite, mergeTips, baseName, baseState, pointedName, pointedDefault, replaceable);
        if (floor != null) growSpeleothem(api, ctx, px, floor + 1, pz, 1, actualStalagmite, mergeTips, baseName, baseState, pointedName, pointedDefault, replaceable);
      };
      for (let dx = -xRadius; dx <= xRadius; dx++) {
        for (let dz = -zRadius; dz <= zRadius; dz++) {
          const chance = getChance(dx, dz);
          placeColumn(origin.x + dx, origin.y, origin.z + dz, dx, dz, wetness, chance, height, density);
        }
      }
      return true;
    },
  };
}

// ---- large_dripstone ----------------------------------------------------
function speleothemHeight(xzDist, radius, scale, bluntness) {
  const CUTOFF = 0.384;
  const xz = Math.max(xzDist, bluntness);
  const r = xz / radius * CUTOFF;
  const part1 = 0.75 * Math.pow(r, 4 / 3);
  const part2 = Math.pow(r, 2 / 3);
  const part3 = (1 / 3) * Math.log(r);
  const h = Math.max(0, scale * (part1 - part2 - part3));
  return h / CUTOFF * radius;
}
function makeLargeDripstone(config, api) {
  const baseName = 'dripstone_block';
  const replaceable = config.replaceable_blocks || '#minecraft:dripstone_replaceable_blocks';
  const searchRange = config.floor_to_ceiling_search_range == null ? 30 : config.floor_to_ceiling_search_range | 0;
  const maxRatio = f(config.max_column_radius_to_cave_height_ratio);
  const minRadiusWind = config.min_radius_for_wind | 0;
  const minBluntWind = f(config.min_bluntness_for_wind);
  const colRadius = config.column_radius;
  const colMin = f(colRadius.min_inclusive ?? 0);
  const colMax = f(colRadius.max_inclusive ?? 0);
  return {
    place(ctx, rng, origin) {
      resetGaussian(rng);
      const world = ctx.world;
      const baseState = api.stateFor(baseName);
      const isEmptyOrWaterOrLava = (st) => api.isAir(st) || blockName(api, st) === 'water' || blockName(api, st) === 'lava';
      const isBaseOrLava = (st) => isBaseState(api, world, st, baseName, replaceable) || blockName(api, st) === 'lava';
      if (!isEmptyOrWater(api, world.stateAt(origin.x, origin.y, origin.z))) return false;
      const col = scanColumn(api, world, origin.x, origin.y, origin.z, searchRange, (st) => isEmptyOrWater(api, st), isBaseOrLava);
      if (!col || col.floor == null || col.ceiling == null) return false;
      const columnHeight = col.ceiling - col.floor - 1;
      if (columnHeight < 4) return false;
      const maxByHeight = Math.trunc(f(f(columnHeight) * maxRatio));
      const maxRadius = Math.max(colMin, Math.min(colMax, maxByHeight));
      const radius = nextIntBetween(rng, colMin, maxRadius);
      const mkSpeleo = (rootY, pointingUp, bluntProv) => {
        const blunt = f(sampleFloat(bluntProv, rng));
        const scale = f(sampleFloat(config.height_scale, rng));
        return { rootX: origin.x, rootY, rootZ: origin.z, pointingUp, radius, blunt: blunt, scale };
      };
      const stalactite = mkSpeleo(col.ceiling - 1, false, config.stalactite_bluntness);
      const stalagmite = mkSpeleo(col.floor + 1, true, config.stalagmite_bluntness);
      const suitable = (s) => s.radius >= minRadiusWind && s.blunt >= minBluntWind;
      let wind = { windX: 0, windZ: 0, originY: 0, maxOffset: 0, active: false };
      if (suitable(stalactite) && suitable(stalagmite)) {
        const speed = f(sampleFloat(config.wind_speed, rng));
        const direction = f(rng.nextFloat() * f(Math.PI));
        wind = {
          windX: f(Math.cos(direction) * speed),
          windZ: f(Math.sin(direction) * speed),
          originY: origin.y,
          maxOffset: 16 - stalactite.radius,
          active: true,
        };
      }
      const windOffset = (p) => {
        if (!wind.active) return { x: p.x, y: p.y, z: p.z };
        const dy = wind.originY - p.y;
        const dx = Math.max(-wind.maxOffset, Math.min(wind.maxOffset, Math.floor(wind.windX * dy)));
        const dz = Math.max(-wind.maxOffset, Math.min(wind.maxOffset, Math.floor(wind.windZ * dy)));
        return { x: p.x + dx, y: p.y, z: p.z + dz };
      };
      const heightAtRadius = (s, checkR) => Math.trunc(speleothemHeight(checkR, s.radius, s.scale, s.blunt));
      const circleEmbedded = (center, xzRadius) => {
        if (isEmptyOrWaterOrLava(world.stateAt(center.x, center.y, center.z))) return false;
        const inc = f(6.0 / xzRadius);
        let angle = 0;
        const TAU = Math.PI * 2;
        while (angle < TAU) {
          const dx = Math.trunc(f(Math.cos(angle) * xzRadius));
          const dz = Math.trunc(f(Math.sin(angle) * xzRadius));
          if (isEmptyOrWaterOrLava(world.stateAt(center.x + dx, center.y, center.z + dz))) return false;
          angle = f(angle + inc);
        }
        return true;
      };
      const moveBack = (s) => {
        while (s.radius > 1) {
          let nx = s.rootX, ny = s.rootY, nz = s.rootZ;
          const maxTries = Math.min(10, heightAtRadius(s, 0));
          for (let t = 0; t < maxTries; t++) {
            if (blockName(api, world.stateAt(nx, ny, nz)) === 'lava') return false;
            const w = windOffset({ x: nx, y: ny, z: nz });
            if (circleEmbedded(w, s.radius)) {
              s.rootX = nx; s.rootY = ny; s.rootZ = nz;
              return true;
            }
            ny += s.pointingUp ? -1 : 1;
          }
          s.radius = Math.trunc(s.radius / 2);
        }
        return false;
      };
      const placeBlocks = (s) => {
        for (let dx = -s.radius; dx <= s.radius; dx++) {
          for (let dz = -s.radius; dz <= s.radius; dz++) {
            const curR = f(Math.sqrt(dx * dx + dz * dz));
            if (curR > f(s.radius)) continue;
            let h = heightAtRadius(s, curR);
            if (h <= 0) continue;
            if (rng.nextFloat() < 0.2) {
              const mul = f(f(rng.nextFloat()) * f(1.0 - 0.8) + f(0.8));
              h = Math.trunc(f(f(h) * mul));
            }
            let x = s.rootX + dx, y = s.rootY, z = s.rootZ + dz;
            let outOfStone = false;
            const maxY = s.pointingUp ? world.heightAt(x, z, 'WORLD_SURFACE_WG') : 2147483647;
            let i = 0;
            while (i < h && y < maxY) {
              const wp = windOffset({ x, y, z });
              const st = world.stateAt(wp.x, wp.y, wp.z);
              if (isEmptyOrWaterOrLava(st)) {
                outOfStone = true;
                setBlock(api, ctx, wp.x, wp.y, wp.z, baseState);
              } else if (outOfStone && api.stateTag(st, world, 'minecraft:base_stone_overworld')) {
                break;
              }
              y += s.pointingUp ? 1 : -1;
              i++;
            }
          }
        }
      };
      const stalValid = moveBack(stalactite);
      const stagValid = moveBack(stalagmite);
      if (stalValid) placeBlocks(stalactite);
      if (stagValid) placeBlocks(stalagmite);
      return true;
    },
  };
}

export function makeGapG2(config, api) {
  if (!config) return null;
  switch (config.type) {
    case 'minecraft:overlay': return makeOverlay(config, api);
    case 'minecraft:single_block_pillar': return makeSingleBlockPillar(config, api);
    case 'minecraft:projected_random_patchy_square': return makeProjectedPatchySquare(config, api);
    case 'minecraft:root_system': return makeRootSystem(config, api);
    case 'minecraft:sculk_patch': return makeSculkPatch263(config, api);
    case 'minecraft:random_neighbor_spread': return makeRandomNeighborSpread(config, api);
    case 'minecraft:stepped_column_cluster': return makeSteppedColumnCluster(config, api);
    case 'minecraft:speleothem': return makeSpeleothem(config, api);
    case 'minecraft:speleothem_cluster': return makeSpeleothemCluster(config, api);
    case 'minecraft:large_dripstone': return makeLargeDripstone(config, api);
    default: return null;
  }
}
