// 26.3 gap placed features, group 3 (JS fallback):
// coral_tree, coral_claw, chorus_plant, end_*, void_start_platform, template.

import {
  hasTemplatePack, tryLoadDefaultPackNode, getTemplate, placeTemplate, resolveId,
} from './template263.js';

const HORIZ = ['north', 'east', 'south', 'west'];
const DIR = {
  north: { x: 0, y: 0, z: -1 },
  east: { x: 1, y: 0, z: 0 },
  south: { x: 0, y: 0, z: 1 },
  west: { x: -1, y: 0, z: 0 },
  up: { x: 0, y: 1, z: 0 },
  down: { x: 0, y: -1, z: 0 },
};
const CW = { north: 'east', east: 'south', south: 'west', west: 'north' };
const CCW = { north: 'west', west: 'south', south: 'east', east: 'north' };
const OPP = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };

function off(p, d, dy = 0) {
  const v = DIR[d];
  return { x: p.x + v.x, y: p.y + v.y + dy, z: p.z + v.z };
}

function blockName(api, state) {
  return api.blockForState(state)?.name || '';
}

// ---- CoralTreeFeature / CoralClawFeature (26.3 placed-feature form) ----
// In 26.3 both take a PlacedFeature (`config.feature`) and call it at every
// generated coral position. The placed feature's own placement predicate
// checks the water/coral conditions; its overlay places the coral and fans.

function shuffle4(rng, arr) {
  for (let i = 3; i >= 1; i--) {
    const j = rng.nextInt(i + 1);
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
}

function coralTree(config, api) {
  return {
    place(ctx, rng, origin) {
      const ref = config.feature;
      let cur = { x: origin.x, y: origin.y, z: origin.z };
      const trunkHeight = rng.nextInt(3) + 1;
      for (let i = 0; i < trunkHeight; i++) {
        if (!api.placeRef(ctx, rng, cur, ref)) return true;
        cur = { x: cur.x, y: cur.y + 1, z: cur.z };
      }
      const top = cur;
      const nBranches = rng.nextInt(3) + 2;
      const dirs = HORIZ.slice();
      shuffle4(rng, dirs);
      for (let b = 0; b < nBranches; b++) {
        const d = dirs[b];
        let bp = off(top, d);
        const branchHeight = rng.nextInt(5) + 2;
        let segmentLength = 0;
        for (let j = 0; j < branchHeight; j++) {
          if (!api.placeRef(ctx, rng, bp, ref)) break;
          segmentLength++;
          bp = { x: bp.x, y: bp.y + 1, z: bp.z };
          if (j === 0 || (segmentLength >= 2 && rng.nextFloat() < 0.25)) {
            bp = off(bp, d);
            segmentLength = 0;
          }
        }
      }
      return true;
    },
  };
}

function coralClaw(config, api) {
  return {
    place(ctx, rng, origin) {
      const ref = config.feature;
      let pos = { x: origin.x, y: origin.y, z: origin.z };
      if (!api.placeRef(ctx, rng, pos, ref)) return false;
      const clawDir = HORIZ[rng.nextInt(4)];
      const nBranches = rng.nextInt(2) + 2;
      const possible = [clawDir, CW[clawDir], CCW[clawDir]];
      for (let i = 2; i >= 1; i--) {
        const j = rng.nextInt(i + 1);
        const t = possible[i]; possible[i] = possible[j]; possible[j] = t;
      }
      for (let b = 0; b < nBranches; b++) {
        const branchDir = possible[b];
        let mp = pos;
        const sidewayLength = rng.nextInt(2) + 1;
        mp = off(mp, branchDir);
        let segDir, inwayLength;
        if (branchDir === clawDir) {
          segDir = clawDir;
          inwayLength = rng.nextInt(3) + 2;
        } else {
          mp = { x: mp.x, y: mp.y + 1, z: mp.z };
          segDir = rng.nextBoolean() ? branchDir : 'up';
          inwayLength = rng.nextInt(3) + 3;
        }
        for (let i = 0; i < sidewayLength; i++) {
          if (!api.placeRef(ctx, rng, mp, ref)) break;
          mp = off(mp, segDir);
        }
        mp = off(mp, OPP[segDir]);
        mp = { x: mp.x, y: mp.y + 1, z: mp.z };
        for (let i = 0; i < inwayLength; i++) {
          mp = off(mp, clawDir);
          if (!api.placeRef(ctx, rng, mp, ref)) break;
          if (rng.nextFloat() < 0.25) mp = { x: mp.x, y: mp.y + 1, z: mp.z };
        }
      }
      return true;
    },
  };
}

// ---- ChorusPlantFeature (ChorusFlowerBlock.generatePlant) --------------

function chorusState(api, world, p) {
  const plant = 'chorus_plant', flower = 'chorus_flower';
  const nameAt = (x, y, z) => blockName(api, world.stateAt(x, y, z));
  const supports = (x, y, z) => {
    const st = world.stateAt(x, y, z);
    return api.stateTag(st, world, 'minecraft:supports_chorus_plant') || nameAt(x, y, z) === 'end_stone';
  };
  const isPlantish = (n) => n === plant || n === flower;
  const belowN = nameAt(p.x, p.y - 1, p.z);
  const down = isPlantish(belowN) || supports(p.x, p.y - 1, p.z);
  return api.stateWith(plant, {
    down: down ? 'true' : 'false',
    up: isPlantish(nameAt(p.x, p.y + 1, p.z)) ? 'true' : 'false',
    north: isPlantish(nameAt(p.x, p.y, p.z - 1)) ? 'true' : 'false',
    east: isPlantish(nameAt(p.x + 1, p.y, p.z)) ? 'true' : 'false',
    south: isPlantish(nameAt(p.x, p.y, p.z + 1)) ? 'true' : 'false',
    west: isPlantish(nameAt(p.x - 1, p.y, p.z)) ? 'true' : 'false',
  });
}

function setChorusPlant(api, world, p) {
  world.setState(p.x, p.y, p.z, chorusState(api, world, p));
}

function chorusAllNeighborsEmpty(world, p, ignore) {
  for (const d of HORIZ) {
    if (d === ignore) continue;
    const n = off(p, d);
    if (!world.isEmptyBlock(n.x, n.y, n.z)) return false;
  }
  return true;
}

function placeDeadFlower(api, world, p) {
  world.setState(p.x, p.y, p.z, api.stateWith('chorus_flower', { age: '5' }));
}

function growChorus(api, world, rng, current, start, maxSpread, depth) {
  let height = rng.nextInt(4) + 1;
  if (depth === 0) height++;
  for (let i = 0; i < height; i++) {
    const target = { x: current.x, y: current.y + i + 1, z: current.z };
    if (!chorusAllNeighborsEmpty(world, target, null)) return;
    setChorusPlant(api, world, target);
    setChorusPlant(api, world, { x: target.x, y: target.y - 1, z: target.z });
  }
  const top = { x: current.x, y: current.y + height, z: current.z };
  let placedStem = false;
  if (depth < 4) {
    let stems = rng.nextInt(4);
    if (depth === 0) stems++;
    for (let s = 0; s < stems; s++) {
      const d = HORIZ[rng.nextInt(4)];
      const target = off(top, d);
      const below = { x: target.x, y: target.y - 1, z: target.z };
      const dx = Math.abs(target.x - start.x), dz = Math.abs(target.z - start.z);
      if (dx < maxSpread && dz < maxSpread
        && world.isEmptyBlock(target.x, target.y, target.z)
        && world.isEmptyBlock(below.x, below.y, below.z)
        && chorusAllNeighborsEmpty(world, target, OPP[d])) {
        placedStem = true;
        setChorusPlant(api, world, target);
        setChorusPlant(api, world, top);
        growChorus(api, world, rng, target, start, maxSpread, depth + 1);
      }
    }
  }
  if (!placedStem) placeDeadFlower(api, world, top);
}

function chorusPlant(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const p = { x: origin.x, y: origin.y, z: origin.z };
      if (!world.isEmptyBlock(p.x, p.y, p.z)) return false;
      const below = world.stateAt(p.x, p.y - 1, p.z);
      const supported = api.stateTag(below, world, 'minecraft:supports_chorus_plant')
        || blockName(api, below) === 'end_stone';
      if (!supported) return false;
      setChorusPlant(api, world, p);
      growChorus(api, world, rng, p, p, 8, 0);
      return true;
    },
  };
}

// ---- EndGatewayFeature --------------------------------------------------

function endGateway(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const air = api.stateFor('air');
      const bedrock = api.stateFor('bedrock');
      const gateway = api.stateFor('end_gateway');
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -2; dy <= 2; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const sameX = dx === 0, sameY = dy === 0, sameZ = dz === 0;
            const end = Math.abs(dy) === 2;
            const x = origin.x + dx, y = origin.y + dy, z = origin.z + dz;
            let st;
            if (sameX && sameY && sameZ) st = gateway;
            else if (sameY) st = air;
            else if ((end && sameX && sameZ) || ((sameX || sameZ) && !end)) st = bedrock;
            else st = air;
            world.setState(x, y, z, st);
          }
        }
      }
      return true;
    },
  };
}

// ---- EndIslandFeature ---------------------------------------------------

function endIsland(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const endStone = api.stateFor('end_stone');
      let size = Math.fround(rng.nextInt(3) + 4);
      let y = 0;
      while (size > 0.5) {
        const start = Math.floor(Math.fround(-size));
        const end = Math.ceil(size);
        const r = Math.fround(Math.fround(size + 1) * Math.fround(size + 1));
        for (let x = start; x <= end; x++) {
          for (let z = start; z <= end; z++) {
            if (Math.fround(x * x + z * z) <= r) {
              world.setState(origin.x + x, origin.y + y, origin.z + z, endStone);
            }
          }
        }
        size = Math.fround(size - Math.fround(rng.nextInt(2) + 0.5));
        y--;
      }
      return true;
    },
  };
}

// ---- EndPlatformFeature -------------------------------------------------

function endPlatform(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const obsidian = api.stateFor('obsidian');
      const air = api.stateFor('air');
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          for (let dy = -1; dy < 3; dy++) {
            world.setState(origin.x + dx, origin.y + dy, origin.z + dz, dy === -1 ? obsidian : air);
          }
        }
      }
      return true;
    },
  };
}

// ---- EndSpikeFeature ----------------------------------------------------

function spikeList(config) {
  const raw = Array.isArray(config.spikes) ? config.spikes : [];
  return raw.map((s) => ({
    cx: (s.center_x ?? s.centerX ?? 0) | 0,
    cz: (s.center_z ?? s.centerZ ?? 0) | 0,
    radius: (s.radius ?? 0) | 0,
    height: (s.height ?? 0) | 0,
    guarded: !!(s.guarded ?? false),
  }));
}

function placeSpike(api, world, spike) {
  const cx = spike.cx, cz = spike.cz, r = spike.radius, h = spike.height;
  const obsidian = api.stateFor('obsidian');
  const air = api.stateFor('air');
  const bedrock = api.stateFor('bedrock');
  const fire = api.defaultState('fire');
  const minY = world.minY;
  for (let y = minY; y <= h + 10; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      for (let z = cz - r; z <= cz + r; z++) {
        const d2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);
        if (d2 <= r * r + 1 && y < h) {
          world.setState(x, y, z, obsidian);
        } else if (y > 65) {
          world.setState(x, y, z, air);
        }
      }
    }
  }
  world.setState(cx, h, cz, bedrock);
  world.setState(cx, h + 1, cz, fire);
  if (spike.guarded) {
    for (let dy = 0; dy <= 3; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          const xWall = Math.abs(dx) === 2;
          const zWall = Math.abs(dz) === 2;
          const onTop = dy === 3;
          if (!xWall && !zWall && !onTop) continue;
          const xEdge = xWall || onTop;
          const zEdge = zWall || onTop;
          const st = api.stateWith('iron_bars', {
            north: xEdge && dz !== -2 ? 'true' : 'false',
            south: xEdge && dz !== 2 ? 'true' : 'false',
            west: zEdge && dx !== -2 ? 'true' : 'false',
            east: zEdge && dx !== 2 ? 'true' : 'false',
            waterlogged: 'false',
          });
          world.setState(cx + dx, h + dy, cz + dz, st);
        }
      }
    }
  }
}

function endSpike(config, api) {
  const spikes = spikeList(config);
  return {
    place(ctx, rng, origin) {
      const cx = Math.floor(origin.x / 16), cz = Math.floor(origin.z / 16);
      for (const sp of spikes) {
        if (Math.floor(sp.cx / 16) === cx && Math.floor(sp.cz / 16) === cz) {
          placeSpike(api, ctx.world, sp);
        }
      }
      return true;
    },
  };
}

// ---- VoidStartPlatformFeature ------------------------------------------

function voidStartPlatform(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const chunkX = origin.x >> 4;
      const chunkZ = origin.z >> 4;
      if (Math.max(Math.abs(chunkX), Math.abs(chunkZ)) > 1) return true;
      const platformY = origin.y + 3;
      const minX = chunkX * 16, minZ = chunkZ * 16;
      const stone = api.stateFor('stone');
      const cobble = api.stateFor('cobblestone');
      for (let z = minZ; z <= minZ + 15; z++) {
        for (let x = minX; x <= minX + 15; x++) {
          if (Math.max(Math.abs(8 - x), Math.abs(8 - z)) <= 16) {
            world.setState(x, platformY, z, x === 8 && z === 8 ? cobble : stone);
          }
        }
      }
      return true;
    },
  };
}

// ---- TemplateFeature ----------------------------------------------------
// Exact 26.3 TemplateFeature (net.minecraft.world.level.levelgen.feature.
// TemplateFeature):
//   TemplateEntry = templates.getRandomOrThrow(random)
//   rotation = Util.getRandom(entry.rotations(), random)
//   pos = origin + rotated(corner) half-size offsets (pivot 0 transform)
//   settings = StructurePlaceSettings().setRotation(rotation).setRandom(random)
//   template.placeInWorld(level, pos, pos, settings, random, 3)
// Templates are the real jar NBT files (desert_well/*, spring/sulfur_spring_*).
// Processors are optional Holder<StructureProcessorList>. RNG draws happen in
// vanilla order: weighted pick, rotation, palette, processors.

const ROTATION_VALUES = [0, 1, 2, 3]; // Rotation.values(): NONE, CW90, 180, CCW90
function parseTemplateRotation(rot) {
  if (typeof rot === 'number') return ((rot | 0) % 4 + 4) % 4;
  const s = String(rot ?? '').trim().toLowerCase().replace(/^minecraft:/, '');
  if (s === 'none' || s === '0') return 0;
  if (s === 'clockwise_90' || s === 'clockwise90' || s === '90') return 1;
  if (s === 'clockwise_180' || s === '180' || s === 'cw180') return 2;
  if (s === 'counterclockwise_90' || s === 'counter_clockwise_90' || s === 'ccw90' || s === '270') return 3;
  return 0;
}

function templateChoices(config) {
  let raw = config.templates;
  if (raw === undefined) raw = config.template;
  if (raw === undefined && config.feature && typeof config.feature === 'object') {
    raw = config.feature.templates ?? config.feature.template;
  }
  if (raw === undefined) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  const out = [];
  for (const e of arr) {
    let id = null, weight = 1, rotations = ROTATION_VALUES;
    if (typeof e === 'string') id = e;
    else if (e && typeof e === 'object') {
      weight = Number.isFinite(Number(e.weight)) ? (Number(e.weight) | 0) : 1;
      if (weight < 0) weight = 0;
      const d = e.data !== undefined ? e.data : e;
      if (typeof d === 'string') id = d;
      else if (d && typeof d === 'object') {
        id = d.id ?? d.template ?? d.location ?? null;
        if (Array.isArray(d.rotations)) rotations = d.rotations.map(parseTemplateRotation);
      }
    }
    if (id) out.push({ id: resolveId(id), weight, rotations });
  }
  return out;
}

function templateFeature(config, api) {
  const choices = templateChoices(config || {});
  const totalWeight = choices.reduce((s, c) => s + c.weight, 0);
  return {
    place(ctx, rng, origin) {
      if (!choices.length || totalWeight <= 0) return false;
      if (!hasTemplatePack() && !tryLoadDefaultPackNode()) return false;
      if (!rng || typeof rng.nextInt !== 'function') return false;
      // WeightedList.getRandomOrThrow: nextInt(totalWeight), then sequential
      // subtraction. The draw happens even when only one entry exists.
      let roll = rng.nextInt(totalWeight);
      let choice = choices[choices.length - 1];
      for (const c of choices) {
        if (c.weight <= 0) continue;
        roll -= c.weight;
        if (roll < 0) { choice = c; break; }
      }
      if (!choice || !choice.rotations.length) return false;
      // Util.getRandom(entry.rotations(), random).
      const rotation = choice.rotations[rng.nextInt(choice.rotations.length)];
      let template;
      try { template = getTemplate(choice.id); } catch { return false; }
      if (!template || !Array.isArray(template.palettes) || !template.palettes.length) return false;
      const size = template.size || [0, 0, 0];
      const sx = size[0] | 0, sy = size[1] | 0, sz = size[2] | 0;
      if (sx < 1 || sy < 1 || sz < 1) return false;
      const halfSX = sx >> 1, halfSZ = sz >> 1;
      // TemplateFeature.getRotatedOffset for Axis.X.getNegative() (WEST) and
      // Axis.Z.getNegative() (NORTH), then converted from the pivot-0 transform
      // coordinates to the JS min-corner/template-space origin.
      let ox = 0, oz = 0;
      if (rotation === 0) { ox = -halfSX; oz = -halfSZ; }
      else if (rotation === 1) { ox = halfSZ; oz = -halfSX; }
      else if (rotation === 2) { ox = halfSX; oz = halfSZ; }
      else { ox = -halfSZ; oz = halfSX; }
      const zeroX = rotation === 1 ? sz - 1 : rotation === 2 ? sx - 1 : 0;
      const zeroZ = rotation === 2 ? sz - 1 : rotation === 3 ? sx - 1 : 0;
      const jsOrigin = {
        x: (origin.x | 0) + ox - zeroX,
        y: (origin.y | 0),
        z: (origin.z | 0) + oz - zeroZ,
      };
      // Vanilla placeInWorld(position=pos, referencePos=pos): the pivot-0 pos.
      const vanillaPos = {
        x: (origin.x | 0) + ox, y: (origin.y | 0), z: (origin.z | 0) + oz,
      };
      // StructurePlaceSettings.getRandomPalette draws nextInt(paletteCount)
      // from settings.random even for one palette.
      const palette = rng.nextInt(template.palettes.length);
      const recordBe = (x, y, z, nbt, info) => {
        const blk = info && info.name ? info.name : '';
        if (api && typeof api.recordBlockEntity === 'function') {
          api.recordBlockEntity(ctx, x, y, z, nbt, blk, info);
        } else if (ctx && typeof ctx.onBlockEntity === 'function') {
          ctx.onBlockEntity(x, y, z, nbt, blk, info);
        } else if (ctx && ctx.world && typeof ctx.world.recordFeatureBlockEntity === 'function') {
          ctx.world.recordFeatureBlockEntity(x, y, z, blk, nbt);
        }
      };
      try {
        placeTemplate(choice.id, {
          origin: jsOrigin,
          targetPosition: vanillaPos,
          referencePos: vanillaPos,
          rotation,
          mirror: 'NONE',
          palette,
          processors: config.processors,
          world: ctx.world,
          random: rng,
          processorRandom: rng,
          noDefaultProcessors: true,
          onBlockEntity: recordBe,
        });
        return true;
      } catch (e) {
        return false;
      }
    },
  };
}

export function makeGapG3(config, api) {
  if (!config || typeof config.type !== 'string') return null;
  switch (config.type) {
    case 'minecraft:coral_tree': return coralTree(config, api);
    case 'minecraft:coral_claw': return coralClaw(config, api);
    case 'minecraft:chorus_plant': return chorusPlant(config, api);
    case 'minecraft:end_gateway': return endGateway(config, api);
    case 'minecraft:end_island': return endIsland(config, api);
    case 'minecraft:end_platform': return endPlatform(config, api);
    case 'minecraft:end_spike': return endSpike(config, api);
    case 'minecraft:void_start_platform': return voidStartPlatform(config, api);
    case 'minecraft:template': return templateFeature(config, api);
    default: return null;
  }
}
