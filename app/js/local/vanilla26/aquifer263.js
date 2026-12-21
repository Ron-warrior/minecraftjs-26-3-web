// vanilla26/aquifer263.js — 26.3 NoiseBasedAquifer.
//
// Native port of the jar's Aquifer.NoiseBasedAquifer: a 4x12x4-block grid of
// aquifer cells, each with a position derived from the `minecraft:aquifer`
// positional random factory. A block below the density surface takes the fluid
// of the nearest cell, blended through the four nearest cells by pressure.
//
// All comparisons and pressure math use Java double; noise samples are Java
// floats. The caller supplies state ids for air/water/lava.

import { Xoroshiro263 } from './noise263.js';

const X_RANGE = 10;
const Y_RANGE = 9;
const Z_RANGE = 10;
const X_SEPARATION = 6;
const Y_SEPARATION = 3;
const Z_SEPARATION = 6;
const X_SPACING = 16;
const Y_SPACING = 12;
const Z_SPACING = 16;
const X_SPACING_SHIFT = 4;
const Z_SPACING_SHIFT = 4;
const WAY_BELOW_MIN_Y = -2048;

const SURFACE_SAMPLING_OFFSETS_IN_CHUNKS = [
  [0, 0], [-2, -1], [-1, -1], [0, -1], [1, -1], [-3, 0], [-2, 0],
  [-1, 0], [1, 0], [-2, 1], [-1, 1], [0, 1], [1, 1],
];

const MTH_GET_SEED = (x, y, z) => {
  const l = BigInt(Math.imul(x, 3129871)) ^ (BigInt(z) * 116129781n) ^ BigInt(y);
  const square = BigInt.asIntN(64, l * l);
  const mixed = BigInt.asIntN(64, BigInt.asIntN(64, square * 42317861n) + BigInt.asIntN(64, l * 11n));
  return BigInt.asIntN(64, mixed >> 16n);
};

export function getSeed263(x, y, z) { return MTH_GET_SEED(x, y, z); }

function floorDiv(a, b) { return Math.floor(a / b); }

function similarity263(d1, d2) { return 1 - (d2 - d1) / 25; }

function clampedMap(x, inMin, inMax, outMin, outMax) {
  const t = Math.max(inMin, Math.min(inMax, x));
  return (t - inMin) / (inMax - inMin) * (outMax - outMin) + outMin;
}

function mapNoClamp(x, inMin, inMax, outMin, outMax) {
  return (x - inMin) / (inMax - inMin) * (outMax - outMin) + outMin;
}

export class FluidStatus263 {
  constructor(level, type) { this.fluidLevel = level | 0; this.fluidType = type | 0; }
  at(y) { return y < this.fluidLevel ? this.fluidType : this.air; }
}

export class Aquifer263 {
  /**
   * @param {object} opts
   * @param {object} opts.ctx density context
   * @param {object} opts.config normalized `aquifers` JSON (barrier, exclusion…)
   * @param {number} opts.minY chunk min block y
   * @param {number} opts.height chunk height
   * @param {number} opts.seaLevel
   * @param {{air:number,water:number,lava:number}} opts.states
   * @param {(x:number,y:number,z:number)=>number} [opts.globalFluid]
   */
  constructor({ ctx, config, minY, height, seaLevel, states, seed = 0, minBlockX = 0, minBlockZ = 0 }) {
    this.ctx = ctx;
    this.minY = minY | 0;
    this.height = height | 0;
    this.seaLevel = seaLevel | 0;
    this.states = states;
    const air = states.air | 0, water = states.water | 0, lava = states.lava | 0;

    this.node = {
      barrier: ctx.parse(config.barrier),
      floodedness: ctx.parse(config.fluid_level_floodedness),
      spread: ctx.parse(config.fluid_level_spread),
      lava: ctx.parse(config.lava),
      exclusion: ctx.parse(config.exclusion),
      surface: ctx.parse(config.surface_level),
    };

    const factory = Xoroshiro263.fromHashOf(ctx.rootFactory, 'minecraft:aquifer').forkPositional();
    this.factory = factory;

    this.air = air;
    this.water = water;
    this.lava = lava;
    this.globalWater = this.status(this.seaLevel, water);
    this.globalLava = this.status(-54, lava);

    // The grid covers the volume being generated (one 16 x height x 16
    // chunk), exactly like NoiseBasedAquifer's constructor: min/max come from
    // volume.minBlockX/Z and volume.maxBlockX/Z, not from the world origin.
    this.minGridX = this.gridX(minBlockX - 5);
    this.maxGridX = this.gridX(minBlockX + 15 - 5) + 1;
    this.gridSizeX = this.maxGridX - this.minGridX + 1;
    this.minGridY = this.gridY(this.minY + 1) - 1;
    const maxGridY = this.gridY(this.minY + this.height + 1) + 1;
    this.gridSizeY = maxGridY - this.minGridY + 1;
    this.minGridZ = this.gridZ(minBlockZ - 5);
    this.maxGridZ = this.gridZ(minBlockZ + 15 - 5) + 1;
    this.gridSizeZ = this.maxGridZ - this.minGridZ + 1;

    const size = this.gridSizeX * this.gridSizeY * this.gridSizeZ;
    this.statusCache = new Array(size).fill(null);
    this.locationCache = new Array(size).fill(null);
    this.surfaceCache = new Map();

    const maxSurface = this.maxSurfaceLevel(
      this.fromGridX(this.minGridX, 0), this.fromGridZ(this.minGridZ, 0),
      this.fromGridX(this.maxGridX, 9), this.fromGridZ(this.maxGridZ, 9),
    );
    const adjusted = maxSurface + 8;
    this.skipSamplingAboveY = this.fromGridY(this.gridY(adjusted + 12) - 1, 11) - 1;
  }

  gridX(x) { return x >> X_SPACING_SHIFT; }
  gridY(y) { return floorDiv(y, Y_SPACING); }
  gridZ(z) { return z >> Z_SPACING_SHIFT; }
  fromGridX(g, d) { return (g << X_SPACING_SHIFT) + d; }
  fromGridY(g, d) { return g * Y_SPACING + d; }
  fromGridZ(g, d) { return (g << Z_SPACING_SHIFT) + d; }

  status(level, type) {
    const air = this.air;
    return {
      fluidLevel: level | 0,
      fluidType: type | 0,
      at(y) { return y < this.fluidLevel ? this.fluidType : air; },
    };
  }

  sameStatus(a, b) { return a.fluidLevel === b.fluidLevel && a.fluidType === b.fluidType; }

  surfaceLevel(x, z) {
    const bx = (x >> 2) << 2, bz = (z >> 2) << 2;
    const key = bx + ',' + bz;
    let v = this.surfaceCache.get(key);
    if (v === undefined) {
      v = Math.floor(this.node.surface.sample(this.ctx, bx, 0, bz));
      this.surfaceCache.set(key, v);
    }
    return v;
  }

  maxSurfaceLevel(x0, z0, x1, z1) {
    let max = -2147483648;
    for (let x = x0; x <= x1; x += 4) {
      for (let z = z0; z <= z1; z += 4) {
        const v = this.surfaceLevel(x, z);
        if (v > max) max = v;
      }
    }
    return max;
  }

  getIndex(gx, gy, gz) {
    return ((gy - this.minGridY) * this.gridSizeZ + (gz - this.minGridZ)) * this.gridSizeX +
      (gx - this.minGridX);
  }

  getAquiferStatus(index) {
    let s = this.statusCache[index];
    if (s) return s;
    const loc = this.location(index);
    s = this.computeFluid(loc.x, loc.y, loc.z);
    this.statusCache[index] = s;
    return s;
  }

  makeLocation(gx, gy, gz) {
    const rng = new Xoroshiro263(
      BigInt.asIntN(64, MTH_GET_SEED(gx, gy, gz) ^ this.factory.seedLo),
      this.factory.seedHi,
    );
    const x = this.fromGridX(gx, rng.nextIntBound(X_RANGE));
    const y = this.fromGridY(gy, rng.nextIntBound(Y_RANGE));
    const z = this.fromGridZ(gz, rng.nextIntBound(Z_RANGE));
    return { x, y, z, level: 0, type: 0 };
  }

  exclusionAt(x, y, z) { return this.node.exclusion.sample(this.ctx, x, y, z); }
  floodednessAt(x, y, z) { return this.node.floodedness.sample(this.ctx, x, y, z); }
  spreadAt(x, y, z) { return this.node.spread.sample(this.ctx, x, y, z); }
  lavaAt(x, y, z) { return this.node.lava.sample(this.ctx, x, y, z); }
  barrierAt(x, y, z) { return this.node.barrier.sample(this.ctx, x, y, z); }

  computeFluid(x, y, z) {
    const global = this.globalStatus(x, y, z);
    let minSurface = 2147483647;
    let blocked = false;
    const yAbove = y + 12, yBelow = y - 12;
    for (const [ox, oz] of SURFACE_SAMPLING_OFFSETS_IN_CHUNKS) {
      const sx = x + (ox << 4), sz = z + (oz << 4);
      const surface = this.surfaceLevel(sx, sz);
      const adjusted = surface + 8;
      const here = ox === 0 && oz === 0;
      if (here && yBelow > adjusted) return global;
      const above = yAbove > adjusted;
      if (!above && !here) continue;
      const fluid = this.globalStatus(sx, adjusted, sz);
      if (fluid.at(adjusted) !== this.air) {
        if (here) blocked = true;
        if (above) return fluid;
      }
      if (surface < minSurface) minSurface = surface;
    }
    const level = this.computeSurfaceLevel(x, y, z, global, minSurface, blocked);
    return this.status(level, this.fluidType(x, y, z, global, level));
  }

  computeSurfaceLevel(x, y, z, global, minSurface, blocked) {
    let d1, d2;
    if (this.exclusionAt(x, y, z) > 0) {
      d1 = -1; d2 = -1;
    } else {
      const distance = this.surfaceLevel(x, z) + 8 - y;
      const t = blocked ? clampedMap(distance, 0, 64, 1, 0) : 0;
      const floodedness = Math.max(-1, Math.min(1, this.floodednessAt(x, y, z)));
      const w1 = mapNoClamp(t, 1, 0, -0.3, 0.8);
      const w2 = mapNoClamp(t, 1, 0, -0.8, 0.4);
      d1 = floodedness - w2;
      d2 = floodedness - w1;
    }
    if (d2 > 0) return global.fluidLevel;
    if (d1 > 0) return this.computeRandomizedFluidSurfaceLevel(x, y, z, minSurface);
    return WAY_BELOW_MIN_Y;
  }

  computeRandomizedFluidSurfaceLevel(x, y, z, maxLevel) {
    const qx = floorDiv(x, 16), qy = floorDiv(y, 40), qz = floorDiv(z, 16);
    const base = qy * 40 + 20;
    const noise = this.spreadAt(qx, qy, qz) * 10;
    const quant = Math.floor(noise / 3) * 3;
    return Math.min(maxLevel, base + quant);
  }

  fluidType(x, y, z, global, level) {
    let type = global.fluidType;
    if (level <= -10 && level !== WAY_BELOW_MIN_Y && global.fluidType !== this.lava) {
      const qx = floorDiv(x, 64), qy = floorDiv(y, 40), qz = floorDiv(z, 64);
      if (Math.abs(this.lavaAt(qx, qy, qz)) > 0.3) type = this.lava;
    }
    return type;
  }

  globalStatus(x, y, z) {
    // NoiseBasedChunkGenerator.createFluidPicker: y < Math.min(-54, seaLevel)
    return y < Math.min(-54, this.seaLevel) ? this.globalLava : this.globalWater;
  }

  calculatePressure(x, y, z, cache, a, b) {
    const stateA = a.at(y), stateB = b.at(y);
    if ((stateA === this.lava && stateB === this.water) ||
        (stateA === this.water && stateB === this.lava)) return 2;
    const d = Math.abs(a.fluidLevel - b.fluidLevel);
    if (d === 0) return 0;
    const avg = 0.5 * (a.fluidLevel + b.fluidLevel);
    const delta = (y + 0.5) - avg;
    const half = d / 2;
    const s = half - Math.abs(delta);
    let pressure;
    if (delta > 0) {
      const t = 0 + s;
      pressure = t > 0 ? t / 1.5 : t / 2.5;
    } else {
      const t = 3 + s;
      pressure = t > 0 ? t / 3 : t / 10;
    }
    let barrier = 0;
    if (pressure >= -2 && pressure <= 2) {
      if (cache.barrier === undefined) cache.barrier = this.barrierAt(x, y, z);
      barrier = cache.barrier;
    }
    return 2 * (barrier + pressure);
  }

  /**
   * @returns {number|null} block state to use, or null for the default solid.
   */
  computeSubstance(x, y, z, density) {
    if (density > 0) return null;
    const global = this.globalStatus(x, y, z);
    if (y > this.skipSamplingAboveY) return global.at(y);
    if (global.at(y) === this.lava) return this.lava;

    const gx = this.gridX(x - 5), gy = this.gridY(y + 1), gz = this.gridZ(z - 5);
    const best = [
      { d: 2147483647, idx: -1 }, { d: 2147483647, idx: -1 },
      { d: 2147483647, idx: -1 }, { d: 2147483647, idx: -1 },
    ];
    for (let i = 0; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (let k = 0; k <= 1; k++) {
          const index = this.getIndex(gx + i, gy + j, gz + k);
          const loc = this.location(index);
          const dx = loc.x - x, dy = loc.y - y, dz = loc.z - z;
          const dist = dx * dx + dy * dy + dz * dz;
          for (let q = 0; q < 4; q++) {
            if (dist < best[q].d) {
              for (let r = 3; r > q; r--) best[r] = best[r - 1];
              best[q] = { d: dist, idx: index };
              break;
            }
          }
        }
      }
    }
    const s0 = this.getAquiferStatus(best[0].idx);
    const sim01 = similarity263(best[0].d, best[1].d);
    const candidate = s0.at(y);
    if (sim01 <= 0) return candidate;
    if (candidate === this.water) {
      const below = this.globalStatus(x, y - 1, z);
      if (below.at(y - 1) === this.lava) return candidate;
    }
    const s1 = this.getAquiferStatus(best[1].idx);
    const pressureCache = {};
    let pressure = sim01 * this.calculatePressure(x, y, z, pressureCache, s0, s1);
    if (density + pressure > 0) return null;
    const sim02 = similarity263(best[0].d, best[2].d);
    const s2 = this.getAquiferStatus(best[2].idx);
    if (sim02 > 0) {
      pressure = sim01 * sim02 * this.calculatePressure(x, y, z, pressureCache, s0, s2);
      if (density + pressure > 0) return null;
    }
    const sim12 = similarity263(best[1].d, best[2].d);
    if (sim12 > 0) {
      pressure = sim01 * sim12 * this.calculatePressure(x, y, z, pressureCache, s1, s2);
      if (density + pressure > 0) return null;
    }
    return candidate;
  }

  location(index) {
    let loc = this.locationCache[index];
    if (loc) return loc;
    const gx = this.minGridX + (index % this.gridSizeX);
    const rem = floorDiv(index, this.gridSizeX);
    const gz = this.minGridZ + (rem % this.gridSizeZ);
    const gy = this.minGridY + floorDiv(rem, this.gridSizeZ);
    loc = this.makeLocation(gx, gy, gz);
    this.locationCache[index] = loc;
    return loc;
  }
}

export const AQUIFER_CONSTANTS = Object.freeze({
  X_RANGE, Y_RANGE, Z_RANGE, X_SEPARATION, Y_SEPARATION, Z_SEPARATION,
  X_SPACING, Y_SPACING, Z_SPACING, WAY_BELOW_MIN_Y,
});
