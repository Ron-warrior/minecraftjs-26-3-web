// 26.3 gap feature group 4 (JS fallback):
// huge_fungus, delta_feature, scattered_ore, fossil.

import {
  hasTemplatePack, tryLoadDefaultPackNode, getTemplate, placeTemplate,
  transformedSize, resolveId,
} from './template263.js';

const f = Math.fround;

const AIR_NAME = 'air';
const NETHER_WART_BLOCK = 'nether_wart_block';
const DELTA_CANNOT_REPLACE = new Set([
  'bedrock', 'nether_bricks', 'nether_brick_fence', 'nether_brick_stairs',
  'nether_wart', 'chest', 'spawner',
]);

function blockName(api, state) {
  const b = api.blockForState(state);
  return b ? b.name : '';
}

function stripMc(s) {
  const v = String(s);
  return v.startsWith('minecraft:') ? v.slice(11) : v;
}

// ---- huge_fungus -------------------------------------------------------
function makeHugeFungus(config, api) {
  function isReplaceable(world, x, y, z, checkPlants) {
    const st = world.stateAt(x, y, z);
    if (!api.isSolidBlock(st)) return true;
    return checkPlants && api.testPredicate(config.replaceable_blocks, world, { x, y, z });
  }

  function placeWeepingVinesColumn(world, rng, x, y0, z, totalHeight, minAge, maxAge) {
    let y = y0;
    for (let height = 0; height <= totalHeight; height++) {
      if (api.isAir(world.stateAt(x, y, z))) {
        if (height === totalHeight || !api.isAir(world.stateAt(x, y - 1, z))) {
          const age = minAge + rng.nextInt(maxAge - minAge + 1);
          const base = api.defaultState('weeping_vines');
          world.setState(x, y, z, api.withProperty(base, 'age', String(age)));
          break;
        }
        world.setState(x, y, z, api.defaultState('weeping_vines_plant'));
      }
      y -= 1;
    }
  }

  function tryPlaceWeepingVines(world, rng, x, y, z) {
    const py = y - 1;
    if (!api.isAir(world.stateAt(x, py, z))) return;
    let goal = 1 + rng.nextInt(5);
    if (rng.nextInt(7) === 0) goal *= 2;
    placeWeepingVinesColumn(world, rng, x, py, z, goal, 23, 25);
  }

  function placeHatBlock(world, rng, x, y, z, hatState, decorState, decorProb, hatProb, vinesProb, placeVines) {
    if (f(rng.nextFloat()) < decorProb) {
      world.setState(x, y, z, decorState);
    } else if (f(rng.nextFloat()) < hatProb) {
      world.setState(x, y, z, hatState);
      if (f(rng.nextFloat()) < vinesProb) tryPlaceWeepingVines(world, rng, x, y, z);
    }
  }

  function placeHatDropBlock(world, rng, x, y, z, hatState, placeVines) {
    const below = world.stateAt(x, y - 1, z);
    if (blockName(api, below) === blockName(api, hatState)) {
      world.setState(x, y, z, hatState);
    } else if (rng.nextFloat() < 0.15) {
      world.setState(x, y, z, hatState);
      if (placeVines && rng.nextInt(11) === 0) tryPlaceWeepingVines(world, rng, x, y, z);
    }
  }

  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const valid = api.stateFromProvider(config.valid_base_block, world, rng, origin);
      const stem = api.stateFromProvider(config.stem_state, world, rng, origin);
      const hat = api.stateFromProvider(config.hat_state, world, rng, origin);
      const decor = api.stateFromProvider(config.decor_state, world, rng, origin);
      if (valid == null || stem == null || hat == null || decor == null) return false;
      const below = world.stateAt(origin.x, origin.y - 1, origin.z);
      if (blockName(api, below) !== blockName(api, valid)) return false;

      let totalHeight = 4 + rng.nextInt(10);
      if (rng.nextInt(12) === 0) totalHeight *= 2;
      const planted = !!config.planted;
      if (!planted) {
        if (origin.y + totalHeight + 1 >= ctx.height) return false;
      }
      const isHuge = !planted && f(rng.nextFloat()) < f(0.06);
      world.setState(origin.x, origin.y, origin.z, api.defaultState(AIR_NAME));

      const hatState = hat;
      // placeStem
      const stemRadius = isHuge ? 1 : 0;
      for (let dx = -stemRadius; dx <= stemRadius; dx++) {
        for (let dz = -stemRadius; dz <= stemRadius; dz++) {
          const cornerOfHugeStem = isHuge && Math.abs(dx) === stemRadius && Math.abs(dz) === stemRadius;
          for (let dy = 0; dy < totalHeight; dy++) {
            const x = origin.x + dx, y = origin.y + dy, z = origin.z + dz;
            if (isReplaceable(world, x, y, z, true)) {
              if (planted) {
                world.setState(x, y, z, stem);
              } else if (cornerOfHugeStem) {
                if (f(rng.nextFloat()) < f(0.1)) world.setState(x, y, z, stem);
              } else {
                world.setState(x, y, z, stem);
              }
            }
          }
        }
      }

      // placeHat
      const placeVines = blockName(api, hat) === NETHER_WART_BLOCK;
      const hatHeight = Math.min(rng.nextInt(1 + Math.floor(totalHeight / 3)) + 5, totalHeight);
      const hatStartY = totalHeight - hatHeight;
      for (let dy = hatStartY; dy <= totalHeight; dy++) {
        let radius = dy < totalHeight - rng.nextInt(3) ? 2 : 1;
        if (hatHeight > 8 && dy < hatStartY + 4) radius = 3;
        if (isHuge) radius += 1;
        for (let dx = -radius; dx <= radius; dx++) {
          for (let dz = -radius; dz <= radius; dz++) {
            const isEdgeX = dx === -radius || dx === radius;
            const isEdgeZ = dz === -radius || dz === radius;
            const inside = !isEdgeX && !isEdgeZ && dy !== totalHeight;
            const corner = isEdgeX && isEdgeZ;
            const isHatBottom = dy < hatStartY + 3;
            const x = origin.x + dx, y = origin.y + dy, z = origin.z + dz;
            if (!isReplaceable(world, x, y, z, false)) continue;
            if (isHatBottom) {
              if (!inside) placeHatDropBlock(world, rng, x, y, z, hatState, placeVines);
            } else if (inside) {
              placeHatBlock(world, rng, x, y, z, hatState, decor, f(0.1), f(0.2), placeVines ? f(0.1) : 0, placeVines);
            } else if (corner) {
              placeHatBlock(world, rng, x, y, z, hatState, decor, f(0.01), f(0.7), placeVines ? f(0.083) : 0, placeVines);
            } else {
              placeHatBlock(world, rng, x, y, z, hatState, decor, f(5.0e-4), f(0.98), placeVines ? f(0.07) : 0, placeVines);
            }
          }
        }
      }
      return true;
    },
  };
}

// ---- delta_feature -----------------------------------------------------
function makeDelta(config, api) {
  function isClear(world, x, y, z, contentsName) {
    const st = world.stateAt(x, y, z);
    const name = blockName(api, st);
    if (name === contentsName) return false;
    if (DELTA_CANNOT_REPLACE.has(name)) return false;
    if (!api.isAir(world.stateAt(x, y + 1, z))) return false;
    if (api.isAir(world.stateAt(x, y - 1, z))) return false;
    if (api.isAir(world.stateAt(x + 1, y, z))) return false;
    if (api.isAir(world.stateAt(x - 1, y, z))) return false;
    if (api.isAir(world.stateAt(x, y, z + 1))) return false;
    if (api.isAir(world.stateAt(x, y, z - 1))) return false;
    return true;
  }

  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const contents = api.stateFromProvider(config.contents, world, rng, origin);
      const rim = api.stateFromProvider(config.rim, world, rng, origin);
      if (contents == null || rim == null) return false;
      const contentsName = blockName(api, contents);
      const spawnRim = rng.nextDouble() < 0.9;
      const rimX = spawnRim ? api.sampleInt(config.rim_size, rng) : 0;
      const rimZ = spawnRim ? api.sampleInt(config.rim_size, rng) : 0;
      const hasRim = spawnRim && rimX !== 0 && rimZ !== 0;
      const radiusX = api.sampleInt(config.size, rng);
      const radiusZ = api.sampleInt(config.size, rng);
      const radiusLimit = Math.max(radiusX, radiusZ);
      let anyPlaced = false;

      const process = (px, py, pz) => {
        if (!isClear(world, px, py, pz, contentsName)) return;
        if (hasRim) {
          anyPlaced = true;
          world.setState(px, py, pz, rim);
        }
        const ox = px + rimX, oz = pz + rimZ;
        if (isClear(world, ox, py, oz, contentsName)) {
          anyPlaced = true;
          world.setState(ox, py, oz, contents);
        }
      };

      for (let d = 0; d <= radiusLimit; d++) {
        const maxX = Math.min(radiusX, d);
        for (let dx = -maxX; dx <= maxX; dx++) {
          const zz = d - Math.abs(dx);
          if (zz > radiusZ) continue;
          process(origin.x + dx, origin.y, origin.z + zz);
          if (zz !== 0) process(origin.x + dx, origin.y, origin.z - zz);
        }
      }
      return anyPlaced;
    },
  };
}

// ---- scattered_ore -----------------------------------------------------
function testRuleTest(api, rule, state, world, x, y, z) {
  if (!rule) return false;
  const ty = stripMc(rule.predicate_type || rule.type || '');
  switch (ty) {
    case 'tag_match':
      return api.stateTag(state, world, String(rule.tag || '').replace(/^#/, ''));
    case 'block_match':
      return blockName(api, state) === stripMc(rule.block || '');
    case 'height_match': {
      const lo = rule.min_inclusive ?? -Infinity;
      const hi = rule.max_inclusive ?? Infinity;
      return y >= lo && y <= hi;
    }
    case 'all_of':
      return (rule.rules || []).every((r) => testRuleTest(api, r, state, world, x, y, z));
    case 'any_of':
      return (rule.rules || []).some((r) => testRuleTest(api, r, state, world, x, y, z));
    case 'not':
      return !testRuleTest(api, rule.rule, state, world, x, y, z);
    default:
      return false;
  }
}

function makeScatteredOre(config, api) {
  const size = config.size | 0;
  const discard = f(config.discard_chance_on_air_exposure || 0);
  const targets = (config.targets || []).map((t) => ({
    target: t.target,
    state: t.state,
  }));

  function shouldSkipAirCheck(rng) {
    if (discard <= 0) return true;
    if (discard >= 1) return false;
    return f(rng.nextFloat()) >= discard;
  }

  function adjacentToAir(world, x, y, z) {
    return api.isAir(world.stateAt(x, y - 1, z)) || api.isAir(world.stateAt(x, y + 1, z))
      || api.isAir(world.stateAt(x, y, z - 1)) || api.isAir(world.stateAt(x, y, z + 1))
      || api.isAir(world.stateAt(x - 1, y, z)) || api.isAir(world.stateAt(x + 1, y, z));
  }

  function canPlaceOre(world, rng, target, state, x, y, z) {
    if (!testRuleTest(api, target.target, state, world, x, y, z)) return false;
    if (shouldSkipAirCheck(rng)) return true;
    return !adjacentToAir(world, x, y, z);
  }

  function randomOffsetInAxis(rng, maxDist) {
    const a = f(rng.nextFloat());
    const b = f(rng.nextFloat());
    const v = f(f(a - b) * f(maxDist));
    return Math.floor(f(v + f(0.5)));
  }

  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const numberOfTries = rng.nextInt(size + 1);
      for (let i = 0; i < numberOfTries; i++) {
        const maxDist = Math.min(i, 7);
        const dx = randomOffsetInAxis(rng, maxDist);
        const dy = randomOffsetInAxis(rng, maxDist);
        const dz = randomOffsetInAxis(rng, maxDist);
        const tx = origin.x + dx, ty = origin.y + dy, tz = origin.z + dz;
        const state = world.stateAt(tx, ty, tz);
        for (const target of targets) {
          if (!canPlaceOre(world, rng, target, state, tx, ty, tz)) continue;
          const st = api.stateFromProvider(target.state, world, rng, { x: tx, y: ty, z: tz });
          if (st != null) world.setState(tx, ty, tz, st);
          break;
        }
      }
      return true;
    },
  };
}

// ---- fossil -------------------------------------------------------------
// 26.3 FossilFeature: pick a base and an overlay template (both uniformly
// from their configured lists), use one shared random rotation and place the
// base with fossil_processors, then the overlay centered on the base
// (X/Z half-size difference, same Y) with overlay_processors. The real jar
// templates are fossil/{spine_*,skull_*} and their *_coal / *_diamonds
// overlays. max_empty_corners_allowed is accepted and not used here: our
// template emitter writes only non-air blocks and has no empty-corner gate.

function pickUniform(list, rng) {
  const n = list.length;
  const i = rng && typeof rng.nextInt === 'function'
    ? rng.nextInt(n)
    : Math.floor((rng && rng.nextFloat ? rng.nextFloat() : 0) * n);
  return list[Math.max(0, Math.min(n - 1, i))];
}

function makeFossil(config, api) {
  const baseList = Array.isArray(config.fossil_structures) ? config.fossil_structures : [];
  const overlayList = Array.isArray(config.overlay_structures) ? config.overlay_structures : [];
  return {
    place(ctx, rng, origin) {
      if (!baseList.length || !overlayList.length) return false;
      if (!hasTemplatePack() && !tryLoadDefaultPackNode()) return false;
      const rotation = rng && typeof rng.nextInt === 'function' ? rng.nextInt(4) : 0;
      const baseId = resolveId(pickUniform(baseList, rng));
      const overlayId = resolveId(pickUniform(overlayList, rng));
      const ox = origin.x | 0, oy = origin.y | 0, oz = origin.z | 0;
      let placed = 0;
      try {
        placed += placeTemplate(baseId, {
          origin: { x: ox, y: oy, z: oz }, rotation, mirror: false,
          processors: config.fossil_processors, world: ctx.world, rng,
        });
        const baseT = getTemplate(baseId), overT = getTemplate(overlayId);
        const bs = transformedSize(baseT.size, rotation);
        const os = transformedSize(overT.size, rotation);
        const dx = (bs[0] - os[0]) >> 1;
        const dz = (bs[2] - os[2]) >> 1;
        placed += placeTemplate(overlayId, {
          origin: { x: ox + dx, y: oy, z: oz + dz }, rotation, mirror: false,
          processors: config.overlay_processors, world: ctx.world, rng,
        });
      } catch (e) {
        return placed > 0;
      }
      return placed > 0;
    },
  };
}

export function makeGapG4(config, api) {
  if (!config || typeof config.type !== 'string') return null;
  switch (config.type) {
    case 'minecraft:huge_fungus': return makeHugeFungus(config, api);
    case 'minecraft:delta_feature': return makeDelta(config, api);
    case 'minecraft:scattered_ore': return makeScatteredOre(config, api);
    case 'minecraft:fossil': return makeFossil(config, api);
    default: return null;
  }
}
