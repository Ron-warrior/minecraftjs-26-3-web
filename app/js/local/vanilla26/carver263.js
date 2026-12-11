// vanilla26/carver263.js — native 26.3 cave carver.
//
// The carver runs on java.util.Random (LegacyRandomSource), not Xoroshiro.
// It writes into a CarvingMask shared by every start chunk in the 17x17
// neighbourhood; after all carvers run, the mask is applied through the same
// aquifer used by the density pass, exactly like applyCarvingMask in
// NoiseBasedChunkGenerator.
//
// Only the cave carver is implemented here. Canyon uses the same tunnel
// plumbing but a different room/tunnel shape and is deliberately left out
// until it can be verified separately.

import { JavaRandom } from '../../modules/shared.js';
import { blockForState } from '../../modules/shared.js';

const f = Math.fround;
const MASK48 = (1n << 48n) - 1n;
const MULT = 0x5DEECE66Dn;
const PI_F = f(Math.PI);

// 26.3 Mth.sin/cos(double): table sampled at i / 10430.378350470453 and
// indexed by the truncated double product, not the old float variant.
const SIN_SCALE = 10430.378350470453;
const SIN = new Float32Array(65536);
for (let i = 0; i < 65536; i++) SIN[i] = f(Math.sin(i / SIN_SCALE));
export const mSin = (v) => SIN[Math.trunc(v * SIN_SCALE) & 65535];
const mCos = (v) => SIN[(Math.trunc(v * SIN_SCALE + 16384.0)) & 65535];

function setSeedBig(r, seed) {
  const s48 = Number((BigInt.asUintN(64, seed) ^ MULT) & MASK48);
  r.s0 = s48 % 65536;
  r.s1 = Math.floor(s48 / 65536) % 65536;
  r.s2 = Math.floor(s48 / 4294967296);
}

/** WorldgenRandom subset (LegacyRandomSource + large-feature seeding). */
export class CarverRandom {
  constructor(seed = 0) { this.r = new JavaRandom(0); this.setSeed(seed); }
  setSeed(seed) { setSeedBig(this.r, BigInt.asIntN(64, BigInt(seed))); }
  setLargeFeatureSeed(seed, cx, cz) {
    const s = BigInt.asIntN(64, BigInt(seed));
    this.setSeed(s);
    const a = BigInt.asIntN(64, this.r.nextLong());
    const b = BigInt.asIntN(64, this.r.nextLong());
    setSeedBig(this.r, BigInt(cx) * a ^ BigInt(cz) * b ^ s);
  }
  nextInt(n) { return this.r.nextInt(n); }
  nextFloat() { return this.r.nextFloat(); }
  nextLong() { return BigInt.asIntN(64, this.r.nextLong()); }
}

function sampleFloat(provider, rng) {
  if (typeof provider === 'number') return f(provider);
  switch (provider.type) {
    case 'minecraft:constant': return f(provider.value);
    case 'minecraft:uniform': {
      const min = f(provider.min_inclusive), max = f(provider.max_exclusive);
      return f(min + f(f(rng.nextFloat()) * f(max - min)));
    }
    case 'minecraft:trapezoid': {
      const min = f(provider.min), max = f(provider.max), plateau = f(provider.plateau);
      const range = f(max - min);
      const half = f(f(range - plateau) / 2);
      const rest = f(range - half);
      return f(f(min + f(rng.nextFloat() * rest)) + f(rng.nextFloat() * half));
    }
    default: throw new Error('carver float provider ' + provider.type);
  }
}

function sampleCount(provider, rng) {
  const min = provider.min_inclusive | 0, max = provider.max_inclusive | 0;
  if ((provider.type || 'minecraft:uniform') === 'minecraft:very_biased_to_bottom') {
    const n = max - min + 1;
    return min + rng.nextInt(rng.nextInt(rng.nextInt(n) + 1) + 1);
  }
  if (provider.type === 'minecraft:constant') return ((provider.value ?? provider.min_inclusive) | 0);
  return min + rng.nextInt(max - min + 1);
}

function resolveAnchor(anchor, minY, height) {
  if (typeof anchor === 'number') return anchor | 0;
  if (anchor && typeof anchor === 'object') {
    if ('absolute' in anchor) return anchor.absolute | 0;
    if ('above_bottom' in anchor) return minY + (anchor.above_bottom | 0);
    if ('below_top' in anchor) return minY + height - 1 - (anchor.below_top | 0);
  }
  throw new Error('carver anchor ' + JSON.stringify(anchor));
}

function sampleHeight(provider, rng, minY, height) {
  if (provider.type === 'minecraft:constant') return resolveAnchor(provider.value, minY, height);
  const min = resolveAnchor(provider.min_inclusive, minY, height);
  const max = resolveAnchor(provider.max_inclusive, minY, height);
  if (min > max) return min;
  return min + rng.nextInt(max - min + 1);
}

class Mask {
  constructor(minY, maxY) { this.minY = minY; this.maxY = maxY; this.set = new Set(); }
  carve(x, y, z) {
    if (y < this.minY || y > this.maxY) return;
    this.set.add(x + z * 16 + (y - this.minY) * 256);
  }
  isEmpty() { return this.set.size === 0; }
}

function canReach(cx, cz, x, z, startStep, endStep, radius) {
  const dx = x - (cx * 16 + 8), dz = z - (cz * 16 + 8);
  const d = endStep - startStep;
  const r = radius + 2 + 16;
  return dx * dx + dz * dz - d * d <= r * r;
}

function shouldSkip(x, y, z, floor) {
  return y <= floor || x * x + y * y + z * z >= 1;
}

function carveEllipsoid(cx, cz, x, y, z, rx, ry, floor, out, skipFn) {
  const midX = cx * 16 + 8, midZ = cz * 16 + 8;
  const reach = 16 + rx * 2;
  if (Math.abs(x - midX) > reach || Math.abs(z - midZ) > reach) return;
  const minX = cx * 16, minZ = cz * 16;
  const x0 = Math.max(Math.floor(x - rx) - minX - 1, 0);
  const x1 = Math.min(Math.floor(x + rx) - minX, 15);
  const y0 = Math.max(Math.floor(y - ry) - 1, out.minY);
  const y1 = Math.min(Math.floor(y + ry) + 1, out.maxY);
  const z0 = Math.max(Math.floor(z - rx) - minZ - 1, 0);
  const z1 = Math.min(Math.floor(z + rx) - minZ, 15);
  for (let lx = x0; lx <= x1; lx++) {
    const wx = minX + lx + 0.5;
    const dx = (wx - x) / rx;
    if (dx * dx >= 1) continue;
    for (let lz = z0; lz <= z1; lz++) {
      const wz = minZ + lz + 0.5;
      const dz = (wz - z) / rx;
      if (dx * dx + dz * dz >= 1) continue;
      for (let wy = y1; wy > y0; wy--) {
        const dy = (wy - 0.5 - y) / ry;
        if (skipFn ? !skipFn(dx, dy, dz, wy, lx, lz) : !shouldSkip(dx, dy, dz, floor)) out.carve(lx, wy, lz);
      }
    }
  }
}

function createRoom(cx, cz, x, y, z, radius, vertical, floor, out) {
  const ry = f(1.5 + radius);
  const ry2 = ry * vertical;
  carveEllipsoid(cx, cz, x + 1, y, z, ry, ry2, floor, out);
}

function createTunnel(cx, cz, seed, x, y, z, horiz, vert, thickness,
  yaw, pitch, startStep, endStep, yScale, floor, out) {
  const rng = new CarverRandom(seed);
  const mid = rng.nextInt((endStep / 2) | 0) + ((endStep / 4) | 0);
  const room = rng.nextInt(6) === 0;
  let driftH = 0, driftV = 0;
  for (let step = startStep; step < endStep; step++) {
    const base = 1.5 + mSin(f(f(f(step) * PI_F) / f(endStep))) * thickness;
    const ry = base * yScale;
    const cp = mCos(pitch);
    x += mCos(yaw) * cp;
    y += mSin(pitch);
    z += mSin(yaw) * cp;
    pitch = f(pitch * (room ? 0.92 : 0.7));
    pitch = f(pitch + f(driftH * 0.1));
    yaw = f(yaw + f(driftV * 0.1));
    driftH = f(driftH * 0.9);
    driftV = f(driftV * 0.75);
    driftH = f(driftH + f(f(rng.nextFloat() - rng.nextFloat()) * f(rng.nextFloat() * 2)));
    driftV = f(driftV + f(f(rng.nextFloat() - rng.nextFloat()) * f(rng.nextFloat() * 4)));
    if (step === mid && thickness > 1) {
      const seed1 = rng.nextLong();
      const s1 = f(rng.nextFloat() * 0.5 + 0.5);
      createTunnel(cx, cz, seed1, x, y, z, horiz, vert, s1,
        f(yaw - f(PI_F / 2)), f(pitch / 3), step, endStep, 1, floor, out);
      const seed2 = rng.nextLong();
      const s2 = f(rng.nextFloat() * 0.5 + 0.5);
      createTunnel(cx, cz, seed2, x, y, z, horiz, vert, s2,
        f(yaw + f(PI_F / 2)), f(pitch / 3), step, endStep, 1, floor, out);
      return;
    }
    if (rng.nextInt(4) === 0) continue;
    if (!canReach(cx, cz, x, z, step, endStep, thickness)) return;
    carveEllipsoid(cx, cz, x, y, z, base * horiz, ry * vert, floor, out);
  }
}

function canyonWidths(cfg, rand, height) {
  const widths = new Float32Array(height);
  let w = 1;
  for (let i = 0; i < height; i++) {
    if (i === 0 || rand.nextInt(cfg.shape.width_smoothness | 0) === 0) {
      w = f(1 + f(rand.nextFloat() * rand.nextFloat()));
    }
    widths[i] = f(w * w);
  }
  return widths;
}

function updateVerticalRadius(rand, base, end, step, cfg) {
  const taper = f(1 - f(Math.abs(f(f(0.5) - f(step / end))) * 2));
  const factor = f(f(cfg.shape.vertical_radius_default_factor) + f(f(cfg.shape.vertical_radius_center_factor) * taper));
  return f(factor * base * f(f(0.75) + f(rand.nextFloat() * f(0.25))));
}

function carveCanyon(cfg, minY, height, startX, startZ, outX, outZ, out) {
  return function run(rand) {
    const maxDistance = 112;
    const x = startX * 16 + rand.nextInt(16);
    const y = sampleHeight(cfg.y, rand, minY, height);
    const z = startZ * 16 + rand.nextInt(16);
    const yaw = f(rand.nextFloat() * f(6.2831855));
    const pitch = sampleFloat(cfg.vertical_rotation, rand);
    const yScale = sampleFloat(cfg.shape.y_scale, rand);
    const thickness = sampleFloat(cfg.shape.thickness, rand);
    const distanceFactor = sampleFloat(cfg.shape.distance_factor, rand);
    const end = Math.trunc(f(f(maxDistance) * distanceFactor));
    const rng = new CarverRandom(rand.nextLong());
    const widths = canyonWidths(cfg, rng, height);
    let driftH = 0, driftV = 0;
    let px = x, py = y, pz = z, pp = pitch, pyaw = yaw;
    for (let step = 0; step < end; step++) {
      const base0 = 1.5 + mSin(f(f(f(step) * PI_F) / f(end))) * thickness;
      const vert0 = base0 * yScale;
      const horiz = base0 * sampleFloat(cfg.shape.horizontal_radius_factor, rng);
      const vert = updateVerticalRadius(rng, vert0, end, step, cfg);
      const cp = mCos(pp);
      px += mCos(pyaw) * cp;
      py += mSin(pp);
      pz += mSin(pyaw) * cp;
      pp = f(pp * 0.7);
      pp = f(pp + f(driftV * 0.05));
      pyaw = f(pyaw + f(driftH * 0.05));
      driftV = f(driftV * 0.8);
      driftH = f(driftH * 0.5);
      driftV = f(driftV + f(f(rng.nextFloat() - rng.nextFloat()) * f(rng.nextFloat() * 2)));
      driftH = f(driftH + f(f(rng.nextFloat() - rng.nextFloat()) * f(rng.nextFloat() * 4)));
      if (rng.nextInt(4) === 0) continue;
      if (!canReach(outX, outZ, px, pz, step, end, thickness)) return;
      carveEllipsoid(outX, outZ, px, py, pz, horiz, vert, -1, out, (dx, dy, dz, wy, lx, lz) => {
        const wx = outX * 16 + lx + 0.5, wz = outZ * 16 + lz + 0.5;
        const nx = (wx - px) / horiz, ny = (wy - 0.5 - py) / vert, nz = (wz - pz) / horiz;
        const idx = wy - minY - 1;
        return (nx * nx + nz * nz) * widths[idx] + ny * ny / 6 >= 1;
      });
    }
  };
}

function carveCave(cfg, minY, height, startX, startZ, outX, outZ, out) {
  return function run(rand) {
    const count = sampleCount(cfg.count, rand);
    for (let i = 0; i < count; i++) {
      const x = startX * 16 + rand.nextInt(16);
      const y = sampleHeight(cfg.y, rand, minY, height);
      const z = startZ * 16 + rand.nextInt(16);
      const horiz = sampleFloat(cfg.horizontal_radius_multiplier, rand);
      const vert = sampleFloat(cfg.vertical_radius_multiplier, rand);
      const startVert = sampleFloat(cfg.start_vertical_radius_multiplier || { type: 'minecraft:constant', value: 1 }, rand);
      const floor = sampleFloat(cfg.floor_level || { type: 'minecraft:constant', value: -1 }, rand);
      let branches = 1;
      if (rand.nextInt(4) === 0) {
        const roomVert = sampleFloat(cfg.room_vertical_radius_multiplier, rand);
        const roomRadius = f(1 + rand.nextFloat() * 6);
        createRoom(outX, outZ, x, y, z, roomRadius, roomVert, floor, out);
        branches += rand.nextInt(4);
      }
      for (let b = 0; b < branches; b++) {
        const yaw = f(rand.nextFloat() * f(6.2831855));
        const pitch = f(f(rand.nextFloat() - 0.5) / 4);
        let thickness = sampleFloat(cfg.thickness, rand);
        if (cfg.weird_thickness_bias && rand.nextInt(10) === 0) {
          thickness = f(thickness * f(1 + f(f(rand.nextFloat() * rand.nextFloat()) * 3)));
        }
        const maxDistance = 112;
        const end = maxDistance - rand.nextInt(maxDistance / 4);
        createTunnel(outX, outZ, rand.nextLong(), x, y, z, horiz, vert,
          thickness, yaw, pitch, 0, end, startVert, floor, out);
      }
    }
  };
}

/**
 * Run every start chunk around (cx,cz) and return the aggregated mask.
 * @param {object} opts {seed,minY,height,carvers:Map<string,object>}
 */
export function carveChunk263(opts) {
  const { seed, minY, height, carvers, cx, cz } = opts;
  const maskMin = minY + 1, maskMax = minY + height - 1 - 7;
  const mask = new Mask(maskMin, maskMax);
  const names = ['minecraft:cave', 'minecraft:cave_extra_underground', 'minecraft:canyon'];
  for (let ox = -8; ox <= 8; ox++) {
    for (let oz = -8; oz <= 8; oz++) {
      const sx = cx + ox, sz = cz + oz;
      for (let i = 0; i < names.length; i++) {
        const cfg = carvers.get(names[i]);
        if (!cfg) continue;
        const rand = new CarverRandom(0);
        rand.setLargeFeatureSeed(BigInt(seed) + BigInt(i), sx, sz);
        if (rand.nextFloat() > cfg.probability) continue;
        if (cfg.type === 'minecraft:canyon') carveCanyon(cfg, minY, height, sx, sz, cx, cz, mask)(rand);
        else carveCave(cfg, minY, height, sx, sz, cx, cz, mask)(rand);
      }
    }
  }
  return mask;
}

/**
 * Replace masked blocks using the same aquifer substance decision, then run
 * NoiseBasedChunkGenerator.applyCarvingMask's hasGrass/topMaterial step: while
 * scanning a carved column top-down, the first carved grass/mycelium switches
 * hasGrass on, and dirt directly below later carved cells is re-evaluated by
 * the surface rule (topMaterial) with the fluid state as `underFluid`.
 */
export function applyCarvingMask263(blocks, mask, opts) {
  if (!mask || mask.isEmpty()) return 0;
  const { minY, height, aquifer, skipState, mat } = opts;
  const x0 = opts.x0 | 0, z0 = opts.z0 | 0;
  const nameAt = (state) => (blockForState(state) || {}).name || '';
  const topAt = (lx, lz) => {
    const base = lx + lz * 16;
    for (let i = height - 1; i >= 0; i--) {
      if (blocks[base + (i << 8)] !== 0) return minY + i + 1;
    }
    return minY;
  };
  const columns = new Map();
  for (const key of mask.set) {
    const col = key & 255;
    let list = columns.get(col);
    if (!list) { list = []; columns.set(col, list); }
    list.push(key >> 8);
  }
  let changed = 0;
  for (const [col, list] of columns) {
    const lx = col & 15, lz = col >> 4;
    list.sort((a, b) => b - a);
    let hasGrass = false;
    for (const iy of list) {
      const y = iy + mask.minY;
      const idx = lx + lz * 16 + (y - minY) * 256;
      const old = blocks[idx];
      if (skipState(old)) continue;
      const oldName = nameAt(old);
      if (oldName === 'grass_block' || oldName === 'mycelium') hasGrass = true;
      const sub = aquifer ? aquifer.computeSubstance(lx + x0, y, lz + z0, 0) : 0;
      if (sub == null) continue;
      blocks[idx] = sub;
      changed++;
      if (!hasGrass || y <= minY || !mat) continue;
      const belowIdx = idx - 256;
      if (nameAt(blocks[belowIdx]) !== 'dirt') continue;
      const subName = nameAt(sub);
      const top = mat.topMaterialAt(lx + x0, y - 1, lz + z0, subName === 'water' || subName === 'lava', topAt);
      if (top != null) blocks[belowIdx] = top;
    }
  }
  return changed;
}

export { Mask as CarvingMask263 };
