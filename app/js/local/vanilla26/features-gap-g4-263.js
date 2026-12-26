// 26.3 gap feature group 4 (JS fallback):
// huge_fungus, delta_feature, scattered_ore, fossil.

import {
  hasTemplatePack, tryLoadDefaultPackNode, getTemplate, placeTemplate,
  transformedSize, resolveId,
} from './template263.js';
import { blockForState as blockStateOf263 } from '../../modules/shared.js';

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
  return v.startsWith('minecraft:') ? v.slice(10) : v;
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
// Exact 26.3 FossilFeature (net.minecraft.world.level.levelgen.feature.
// FossilFeature):
//   rotation = Rotation.getRandom(random) -> nextInt(4)
//   fossilIndex = random.nextInt(fossilStructures.size())
//   boundingBox = chunk +-16 blocks, full world height
//   size = base.getSize(rotation); lowCorner = origin - (size/2, 0, size/2)
//   lowestSurfaceY = min(origin.y, OCEAN_FLOOR_WG height over the footprint)
//   targetY = max(lowestSurfaceY - 15 - nextInt(10), minY + 10)
//   targetPos = getZeroPositionWithTransform(lowCorner.atY(targetY), NONE, rot)
//   countEmptyCorners(boundingBox) > max_empty_corners_allowed -> false
//   base.placeInWorld(fossil_processors), overlay.placeInWorld(overlay_processors)
// Both templates use the SAME index and the SAME targetPos; palette picks and
// BlockRotProcessor draws come from the feature's WorldgenRandom.

function zeroShiftForSize(size, rotation) {
  const sx = size[0] | 0, sz = size[2] | 0;
  if (rotation === 1) return [sz - 1, 0, 0];
  if (rotation === 2) return [sx - 1, 0, sz - 1];
  if (rotation === 3) return [0, 0, sx - 1];
  return [0, 0, 0];
}

function fossilBlockName(api, state) {
  const b = api && typeof api.blockForState === 'function'
    ? api.blockForState(state) : blockStateOf263(state);
  return b ? b.name : '';
}

function makeFossil(config, api) {
  const baseList = Array.isArray(config.fossil_structures) ? config.fossil_structures : [];
  const overlayList = Array.isArray(config.overlay_structures) ? config.overlay_structures : [];
  const maxEmptyCorners = Number.isFinite(Number(config.max_empty_corners_allowed))
    ? Number(config.max_empty_corners_allowed) | 0 : 4;
  return {
    place(ctx, rng, origin) {
      if (!baseList.length || !overlayList.length || baseList.length !== overlayList.length) return false;
      if (!hasTemplatePack() && !tryLoadDefaultPackNode()) return false;
      if (!rng || typeof rng.nextInt !== 'function') return false;
      const world = ctx.world;
      const minY = Number.isFinite(world.minY) ? world.minY | 0 : -64;
      const height = Number.isFinite(world.height) ? world.height | 0 : 384;
      const maxY = minY + height - 1;
      // Rotation.getRandom(random).
      const rotation = rng.nextInt(4);
      // One index selects both the base and its paired overlay template.
      const fossilIndex = rng.nextInt(baseList.length);
      const baseId = resolveId(baseList[fossilIndex]);
      const overlayId = resolveId(overlayList[fossilIndex]);
      let baseT, overlayT;
      try {
        baseT = getTemplate(baseId);
        overlayT = getTemplate(overlayId);
      } catch (e) {
        return false;
      }
      if (!baseT || !overlayT) return false;
      if (!Array.isArray(baseT.palettes) || !baseT.palettes.length) return false;
      if (!Array.isArray(overlayT.palettes) || !overlayT.palettes.length) return false;
      const ox = origin.x | 0, oy = origin.y | 0, oz = origin.z | 0;
      const chunkX = Math.floor(ox / 16), chunkZ = Math.floor(oz / 16);
      const minX = chunkX * 16 - 16, maxX = chunkX * 16 + 31;
      const minZ = chunkZ * 16 - 16, maxZ = chunkZ * 16 + 31;
      const clip = [minX, minY, minZ, maxX, maxY, maxZ];
      const size = transformedSize(baseT.size, rotation);
      const lowCorner = { x: ox - (size[0] >> 1), y: oy, z: oz - (size[2] >> 1) };
      let lowestSurfaceY = oy;
      if (typeof world.heightAt === 'function') {
        for (let xscan = 0; xscan < size[0]; xscan++) {
          for (let zscan = 0; zscan < size[2]; zscan++) {
            const h = world.heightAt(lowCorner.x + xscan, lowCorner.z + zscan, 'OCEAN_FLOOR_WG');
            if (Number.isFinite(h) && h < lowestSurfaceY) lowestSurfaceY = h | 0;
          }
        }
      }
      const targetY = Math.max(lowestSurfaceY - 15 - rng.nextInt(10), minY + 10);
      const baseZero = zeroShiftForSize(baseT.size, rotation);
      const targetPos = {
        x: lowCorner.x + baseZero[0], y: targetY, z: lowCorner.z + baseZero[2],
      };
      // getBoundingBox(settings, targetPos) with rotation pivot 0 is the
      // transformed footprint starting at lowCorner.
      const box = [
        lowCorner.x, targetY, lowCorner.z,
        lowCorner.x + size[0] - 1, targetY + size[1] - 1, lowCorner.z + size[2] - 1,
      ];
      // countEmptyCorners: 8 box corners; air / water / lava count as empty.
      let emptyCorners = 0;
      for (const cy of [box[1], box[4]]) {
        for (const cx of [box[0], box[3]]) {
          for (const cz of [box[2], box[5]]) {
            const nm = fossilBlockName(api, world.stateAt(cx, cy, cz));
            const air = !nm || nm === 'air' || nm === 'cave_air' || nm === 'void_air';
            if (air || nm === 'water' || nm === 'lava') emptyCorners++;
          }
        }
      }
      if (emptyCorners > maxEmptyCorners) return false;
      const recordBe = (x, y, z, nbt, info) => {
        const blk = info && info.name ? info.name : '';
        if (api && typeof api.recordBlockEntity === 'function') api.recordBlockEntity(ctx, x, y, z, nbt, blk, info);
        else if (ctx && typeof ctx.onBlockEntity === 'function') ctx.onBlockEntity(x, y, z, nbt, blk, info);
        else if (world && typeof world.recordFeatureBlockEntity === 'function') world.recordFeatureBlockEntity(x, y, z, blk, nbt);
      };
      const placeOne = (id, tmpl, processors) => {
        // StructurePlaceSettings.setRandom(random).getRandomPalette draws
        // nextInt(paletteCount) inside placeTemplate, in vanilla block order
        // (base palette, base processors, overlay palette, overlay processors).
        const zero = zeroShiftForSize(tmpl.size, rotation);
        const jsOrigin = {
          x: targetPos.x - zero[0], y: targetPos.y, z: targetPos.z - zero[2],
        };
        placeTemplate(id, {
          origin: jsOrigin,
          targetPosition: targetPos,
          referencePos: targetPos,
          rotation,
          mirror: 'NONE',
          settingsRandom: rng,
          processors,
          clip,
          world,
          random: rng,
          processorRandom: rng,
          noDefaultProcessors: true,
          onBlockEntity: recordBe,
        });
      };
      try {
        placeOne(baseId, baseT, config.fossil_processors);
        placeOne(overlayId, overlayT, config.overlay_processors);
      } catch (e) {
        return false;
      }
      return true;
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
