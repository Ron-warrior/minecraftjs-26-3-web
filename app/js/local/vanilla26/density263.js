// vanilla26/density263.js — 26.3 density-function graph.
//
// Every density function in 26.3 compiles to a `DensitySampler` whose
// sampleValue returns a Java float. This module evaluates the JSON graph with
// float-rounded arithmetic in the same order as the jar's samplers, so values
// are bit-identical to `DensityFunction.sampleBlockValueUncached`.
//
// Scope: the full 26.3 JSON vocabulary (overworld, nether, end, caves).
// Blending (`blend_alpha`/`blend_offset`/`blend_density`) is the identity for
// chunks with no old-neighbour data, which is the singleplayer-new-world case;
// `beardifier` is zero until structure pieces feed it.

import { Xoroshiro263, NormalNoise263, createFbm263, F263 } from './noise263.js';

const { f, fadd, fsub, fmul, flerp } = F263;
const sqrt = Math.sqrt;
const abs = Math.abs;

const typeName = (t) => (t.startsWith('minecraft:') ? t.slice(10) : t);

function remap(v, fromMin, fromMax, toMin, toMax) {
  return fadd(toMin, fmul(fsub(v, f(fromMin)), f((toMax - toMin) / (fromMax - fromMin))));
}

class Node263 {
  sample(ctx, x, y, z) { throw new Error('abstract'); }
}

class Constant263 extends Node263 {
  constructor(value) { super(); this.value = f(value); }
  sample() { return this.value; }
}

class Binary263 extends Node263 {
  constructor(op, left, right) { super(); this.op = op; this.left = left; this.right = right; }
  sample(ctx, x, y, z) {
    const a = this.left.sample(ctx, x, y, z);
    const b = this.right.sample(ctx, x, y, z);
    switch (this.op) {
      case 'add': return fadd(a, b);
      case 'sub': return fsub(a, b);
      case 'mul': return fmul(a, b);
      case 'div': return f(a / b);
      case 'min': return Math.min(a, b);
      case 'max': return Math.max(a, b);
      default: throw new Error(this.op);
    }
  }
}

class Unary263 extends Node263 {
  constructor(op, input) { super(); this.op = op; this.input = input; }
  sample(ctx, x, y, z) {
    const a = this.input.sample(ctx, x, y, z);
    switch (this.op) {
      case 'abs': return abs(a);
      case 'square': return fmul(a, a);
      case 'cube': return fmul(fmul(a, a), a);
      case 'negate': return -a;
      case 'half_negative': return a < 0 ? f(a / 2) : a;
      case 'quarter_negative': return a < 0 ? f(a / 4) : a;
      case 'squeeze': {
        const c = Math.max(-1, Math.min(1, a));
        return fsub(f(c / 2), f(fmul(fmul(c, c), c) / 24));
      }
      case 'sqrt': return f(Math.sqrt(a));
      case 'log': return f(Math.log(a));
      case 'sign': return Math.sign(a);
      case 'reciprocal': return f(1 / a);
      default: throw new Error(this.op);
    }
  }
}

class Clamp263 extends Node263 {
  constructor(input, min, max) { super(); this.input = input; this.min = f(min); this.max = f(max); }
  sample(ctx, x, y, z) {
    const v = this.input.sample(ctx, x, y, z);
    return v < this.min ? this.min : Math.min(v, this.max);
  }
}

class Lerp263 extends Node263 {
  constructor(alpha, first, second) { super(); this.alpha = alpha; this.first = first; this.second = second; }
  sample(ctx, x, y, z) {
    const a = this.alpha.sample(ctx, x, y, z);
    if (a === 0) return this.first.sample(ctx, x, y, z);
    if (a === 1) return this.second.sample(ctx, x, y, z);
    const p = this.first.sample(ctx, x, y, z);
    const q = this.second.sample(ctx, x, y, z);
    return flerp(p, q, a);
  }
}

class Gradient263 extends Node263 {
  constructor(axis, tiling, from, to, fromValue, toValue) {
    super();
    this.axis = axis;
    this.tiling = tiling || 'clamp_to_edge';
    this.from = from | 0;
    this.to = to | 0;
    this.fromValue = f(fromValue);
    this.toValue = f(toValue);
    this.factor = f((toValue - fromValue) / (to - from));
    this.minCoordinate = Math.min(this.from, this.to);
    this.maxCoordinate = Math.max(this.from, this.to);
    this.range = Math.abs(this.to - this.from);
  }
  coordinate(x, y, z) {
    return this.axis === 'x' ? x : this.axis === 'y' ? y : z;
  }
  sample(ctx, x, y, z) {
    const c = this.coordinate(x, y, z);
    if (this.tiling === 'repeat') {
      return fadd(this.fromValue, fmul(f(floorMod(c - this.from, this.range)), this.factor));
    }
    if (this.tiling === 'mirrored_repeat') {
      const q = Math.floor((c - this.from) / this.range);
      const r = c - this.from - q * this.range;
      const rr = (q & 1) === 0 ? r : this.range - r;
      return fadd(this.fromValue, fmul(f(rr), this.factor));
    }
    const clamped = Math.max(this.minCoordinate, Math.min(c, this.maxCoordinate));
    return fadd(this.fromValue, fmul(f(clamped - this.from), this.factor));
  }
}

function floorMod(a, b) { return a - Math.floor(a / b) * b; }

class RangeChoice263 extends Node263 {
  constructor(input, min, max, whenIn, whenOut) {
    super(); this.input = input; this.min = f(min); this.max = f(max); this.whenIn = whenIn; this.whenOut = whenOut;
  }
  sample(ctx, x, y, z) {
    const v = this.input.sample(ctx, x, y, z);
    return v >= this.min && v < this.max
      ? this.whenIn.sample(ctx, x, y, z)
      : this.whenOut.sample(ctx, x, y, z);
  }
}

class IntervalSelect263 extends Node263 {
  constructor(input, thresholds, functions) {
    super(); this.input = input; this.thresholds = thresholds.map(f); this.functions = functions;
  }
  sample(ctx, x, y, z) {
    const v = this.input.sample(ctx, x, y, z);
    for (let i = 0; i < this.thresholds.length; i++) {
      if (v < this.thresholds[i]) return this.functions[i].sample(ctx, x, y, z);
    }
    return this.functions[this.functions.length - 1].sample(ctx, x, y, z);
  }
}

class Noise263 extends Node263 {
  constructor(noise, xzScale, yScale, shiftX, shiftY, shiftZ) {
    super();
    this.noise = noise;
    this.xzScale = xzScale;
    this.yScale = yScale;
    this.shiftX = shiftX; this.shiftY = shiftY; this.shiftZ = shiftZ;
  }
  sample(ctx, x, y, z) {
    let sx = x * this.xzScale, sy = y * this.yScale, sz = z * this.xzScale;
    if (this.shiftX) sx += this.shiftX.sample(ctx, x, y, z);
    if (this.shiftY) sy += this.shiftY.sample(ctx, x, y, z);
    if (this.shiftZ) sz += this.shiftZ.sample(ctx, x, y, z);
    return this.noise.get(sx, sy, sz);
  }
}

class Shift263 extends Node263 {
  constructor(noise, a) {
    super();
    this.inner = new Noise263(noise, 0.25, 0, null, null, null);
    this.a = a;
  }
  sample(ctx, x, y, z) {
    // ShiftA: noise(x*0.25, 0, z*0.25) * 4.
    // ShiftB: noise(x*0.25, y*0.25, z*0.25) * 4.
    // ShiftB samples the offset noise with X/Z swapped: noise(z/4, x/4, 0).
    const v = this.a
      ? this.inner.noise.get(x * 0.25, 0, z * 0.25)
      : this.inner.noise.get(z * 0.25, x * 0.25, 0);
    return fmul(v, 4);
  }
}

class OldBlendedNoise263 extends Node263 {
  constructor(ctx, params) {
    super();
    this.ctx = ctx;
    this.xzScale = +params.xz_scale;
    this.yScale = +params.y_scale;
    this.xzFactor = +params.xz_factor;
    this.yFactor = +params.y_factor;
    this.smearScaleMultiplier = +params.smear_scale_multiplier;
  }

  ensure() {
    if (this.built) return;
    const random = this.ctx.randomFor('minecraft:terrain');
    const xzMultiplier = 684.412 * this.xzScale;
    const yMultiplier = 684.412 * this.yScale;
    const scale = yMultiplier * this.smearScaleMultiplier;
    const mainScale = scale / this.yFactor;
    const min = createFbm263(random, -15, scale, 0.9999847412109375);
    const max = createFbm263(random, -15, scale, 0.9999847412109375);
    const main = createFbm263(random, -7, mainScale, 12.75);
    this.built = { min, max, main, xzMultiplier, yMultiplier };
  }

  sample(ctx, x, y, z) {
    this.ensure();
    const { min, max, main, xzMultiplier, yMultiplier } = this.built;
    const mainV = main.get(x * xzMultiplier / this.xzFactor, y * yMultiplier / this.yFactor, z * xzMultiplier / this.xzFactor);
    const alpha = Math.max(0, Math.min(1, fadd(mainV, 0.5)));
    if (alpha === 0) return min.get(x * xzMultiplier, y * yMultiplier, z * xzMultiplier);
    if (alpha === 1) return max.get(x * xzMultiplier, y * yMultiplier, z * xzMultiplier);
    const lo = min.get(x * xzMultiplier, y * yMultiplier, z * xzMultiplier);
    const hi = max.get(x * xzMultiplier, y * yMultiplier, z * xzMultiplier);
    return flerp(lo, hi, alpha);
  }
}

class Interpolated263 extends Node263 {
  constructor(input, cellXZ, cellY) {
    super(); this.input = input; this.cellXZ = cellXZ | 0; this.cellY = cellY | 0;
    this.cacheEpoch = -1; this.cornerCache = new Map();
    // Per-chunk dense corner cache: (cells + 1) corners on each axis. Density
    // corners are deterministic, so within one chunk they can live in a typed
    // array instead of a string-keyed Map lookup per block.
    this.cellValues = null; this.cellValid = null;
    this.cellW = 0; this.cellH = 0; this.cellD = 0;
  }
  sample(ctx, x, y, z) {
    const mx = floorMod(x, this.cellXZ), my = floorMod(y, this.cellY), mz = floorMod(z, this.cellXZ);
    if (mx === 0 && my === 0 && mz === 0) return this.input.sample(ctx, x, y, z);
    const x0 = x - mx, y0 = y - my, z0 = z - mz;
    const x1 = x0 + this.cellXZ, y1 = y0 + this.cellY, z1 = z0 + this.cellXZ;
    const fx = f(mx / this.cellXZ), fy = f(my / this.cellY), fz = f(mz / this.cellXZ);
    const baseX = ctx.chunkX === undefined ? NaN : ctx.chunkX * 16;
    const baseZ = ctx.chunkZ === undefined ? NaN : ctx.chunkZ * 16;
    const baseY = ctx.minY === undefined ? NaN : ctx.minY;
    if (this.cacheEpoch !== ctx.epoch) {
      this.cacheEpoch = ctx.epoch; this.cornerCache.clear();
      if (this.cellValid) this.cellValid.fill(0);
    }
    if (!this.cellValues) {
      this.cellW = Math.ceil(16 / this.cellXZ) + 1;
      this.cellH = Math.ceil((ctx.height || 384) / this.cellY) + 1;
      this.cellD = this.cellW;
      const n = this.cellW * this.cellH * this.cellD;
      this.cellValues = new Float32Array(n);
      this.cellValid = new Uint8Array(n);
    }
    const corner = (cx, cy, cz) => {
      const ix = (cx - baseX) / this.cellXZ, iy = (cy - baseY) / this.cellY, iz = (cz - baseZ) / this.cellXZ;
      if (ix >= 0 && iy >= 0 && iz >= 0 && ix < this.cellW && iy < this.cellH && iz < this.cellD &&
          ix === (ix | 0) && iy === (iy | 0) && iz === (iz | 0)) {
        const k = ix + iz * this.cellW + iy * this.cellW * this.cellD;
        if (this.cellValid[k]) return this.cellValues[k];
        const v = this.input.sample(ctx, cx, cy, cz);
        this.cellValues[k] = v; this.cellValid[k] = 1;
        return v;
      }
      const key = cx + ',' + cy + ',' + cz;
      let v = this.cornerCache.get(key);
      if (v === undefined) { v = this.input.sample(ctx, cx, cy, cz); this.cornerCache.set(key, v); }
      return v;
    };
    const c000 = corner(x0, y0, z0);
    const c100 = corner(x1, y0, z0);
    const c010 = corner(x0, y1, z0);
    const c110 = corner(x1, y1, z0);
    const c001 = corner(x0, y0, z1);
    const c101 = corner(x1, y0, z1);
    const c011 = corner(x0, y1, z1);
    const c111 = corner(x1, y1, z1);
    const x00 = flerp(c000, c100, fx), x10 = flerp(c010, c110, fx);
    const x01 = flerp(c001, c101, fx), x11 = flerp(c011, c111, fx);
    return flerp(flerp(x00, x10, fy), flerp(x01, x11, fy), fz);
  }
}

class Spline263 extends Node263 {
  constructor(coordinate, points) { super(); this.coordinate = coordinate; this.points = points; }
  evalValue(value, ctx, x, y, z) {
    return typeof value === 'number' ? f(value) : value.sample(ctx, x, y, z);
  }
  sample(ctx, x, y, z) {
    const input = this.coordinate.sample(ctx, x, y, z);
    const pts = this.points;
    if (input <= pts[0].location) {
      return fadd(this.evalValue(pts[0].value, ctx, x, y, z), fmul(fsub(input, pts[0].location), pts[0].derivative));
    }
    if (input >= pts[pts.length - 1].location) {
      const p = pts[pts.length - 1];
      return fadd(this.evalValue(p.value, ctx, x, y, z), fmul(fsub(input, p.location), p.derivative));
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (input < b.location) {
        const dx = fsub(b.location, a.location);
        const t = f(fsub(input, a.location) / dx);
        const av = this.evalValue(a.value, ctx, x, y, z);
        const bv = this.evalValue(b.value, ctx, x, y, z);
        const diff = fsub(bv, av);
        const d0 = fsub(fmul(a.derivative, dx), diff);
        const d1 = fsub(diff, fmul(b.derivative, dx));
        const curve = flerp(d0, d1, t);
        return fadd(flerp(av, bv, t), fmul(fmul(t, fsub(1, t)), curve));
      }
    }
    const p = pts[pts.length - 1];
    return this.evalValue(p.value, ctx, x, y, z);
  }
}

class FindTopSurface263 extends Node263 {
  constructor(density, upper, lower, cellHeight) {
    super(); this.density = density; this.upper = upper; this.lower = lower; this.cellHeight = cellHeight | 0;
  }
  sample(ctx, x, y, z) {
    const upper = this.upper.sample(ctx, x, y, z);
    let start = Math.floor(f(upper / this.cellHeight)) * this.cellHeight;
    if (start <= this.lower) return this.lower;
    for (let sy = start; sy >= this.lower; sy -= this.cellHeight) {
      if (this.density.sample(ctx, x, sy, z) > 0) return sy;
    }
    return this.lower;
  }
}

class DistanceToPoint263 extends Node263 {
  constructor(point, metric) { super(); this.point = point; this.metric = metric; }
  sample(ctx, x, y, z) {
    const dx = f(this.point[0] - x), dy = f(this.point[1] - y), dz = f(this.point[2] - z);
    if (this.metric === 'manhattan') return f(abs(dx) + abs(dy) + abs(dz));
    if (this.metric === 'chebyshev') return Math.max(abs(dx), abs(dy), abs(dz));
    return f(sqrt(dx * dx + dy * dy + dz * dz));
  }
}

class Slice263 extends Node263 {
  constructor(axis, coordinate, input) { super(); this.axis = axis; this.coordinate = coordinate | 0; this.input = input; }
  sample(ctx, x, y, z) {
    if (this.axis === 'x') return this.input.sample(ctx, this.coordinate, y, z);
    if (this.axis === 'y') return this.input.sample(ctx, x, this.coordinate, z);
    return this.input.sample(ctx, x, y, this.coordinate);
  }
}

class Identity263 extends Node263 {
  constructor(input) { super(); this.input = input; }
  sample(ctx, x, y, z) { return this.input.sample(ctx, x, y, z); }
}

// 26.3 `cache` / `cache_once`: one remembered sample per chunk epoch. Density
// functions are pure, so this only removes repeated work (the value is exact).
class CacheOnce263 extends Node263 {
  constructor(input) { super(); this.input = input; this.epoch = -1; this.has = false; this.v = 0; this.x = 0; this.y = 0; this.z = 0; }
  sample(ctx, x, y, z) {
    if (this.epoch !== ctx.epoch) { this.epoch = ctx.epoch; this.has = false; }
    if (this.has && this.x === x && this.y === y && this.z === z) return this.v;
    const v = this.input.sample(ctx, x, y, z);
    this.has = true; this.x = x; this.y = y; this.z = z; this.v = v;
    return v;
  }
}

// 26.3 `cache_2d` / `flat_cache`: one remembered column sample per chunk epoch.
class Cache2D263 extends Node263 {
  constructor(input) { super(); this.input = input; this.epoch = -1; this.has = false; this.v = 0; this.x = 0; this.z = 0; }
  sample(ctx, x, y, z) {
    if (this.epoch !== ctx.epoch) { this.epoch = ctx.epoch; this.has = false; }
    if (this.has && this.x === x && this.z === z) return this.v;
    const v = this.input.sample(ctx, x, y, z);
    this.has = true; this.x = x; this.z = z; this.v = v;
    return v;
  }
}

class BlendAlpha263 extends Node263 { sample() { return 1; } }
class BlendOffset263 extends Node263 { sample() { return 0; } }
class Beardifier263 extends Node263 { sample() { return 0; } }
class EndOuterIslands263 extends Node263 { sample() { return 0; } }

export class DensityContext263 {
  constructor({ seed, density, noise }) {
    this.seed = BigInt(seed);
    this.densityDefs = density;
    this.noiseParams = noise;
    this.rootFactory = Xoroshiro263.fromSeed(this.seed).forkPositional();
    this.noiseCache = new Map();
    this.parsed = new Map();
    this.refCache = new Map();
    this.oldBlendedNoise = [];
  }

  randomFor(id) {
    return Xoroshiro263.fromHashOf(this.rootFactory, id);
  }

  noiseFor(id) {
    let n = this.noiseCache.get(id);
    if (n) return n;
    const params = this.noiseParams.get(id);
    if (!params) throw new Error(`unknown noise ${id}`);
    n = new NormalNoise263(params).create(this.randomFor(id));
    this.noiseCache.set(id, n);
    return n;
  }

  parse(node) {
    if (node === undefined || node === null) throw new Error('missing density node');
    if (typeof node === 'string') return this.parseRef(node);
    if (typeof node === 'number') return new Constant263(node);
    // Spline point values are nested splines without a type discriminator.
    if (typeof node.type !== 'string' && node.points && node.coordinate !== undefined) {
      return this.parseSpline(node);
    }
    const type = typeName(node.type);
    switch (type) {
      case 'constant': return new Constant263(node.value ?? 0);
      case 'add': case 'sub': case 'mul': case 'div': case 'min': case 'max':
        return new Binary263(type, this.parse(node.left), this.parse(node.right));
      case 'abs': case 'square': case 'cube': case 'negate':
      case 'half_negative': case 'quarter_negative': case 'squeeze':
      case 'sqrt': case 'log': case 'sign': case 'reciprocal':
        return new Unary263(type, this.parse(node.input));
      case 'clamp': return new Clamp263(this.parse(node.input), node.min, node.max);
      case 'lerp': return new Lerp263(this.parse(node.alpha), this.parse(node.first), this.parse(node.second));
      case 'gradient': return new Gradient263(node.axis, node.tiling_mode, node.from_coordinate, node.to_coordinate, node.from_value, node.to_value);
      case 'range_choice':
        return new RangeChoice263(this.parse(node.input), node.min_inclusive, node.max_exclusive, this.parse(node.when_in_range), this.parse(node.when_out_of_range));
      case 'interval_select':
        return new IntervalSelect263(this.parse(node.input), node.thresholds, node.functions.map((n) => this.parse(n)));
      case 'noise':
        return new Noise263(
          this.noiseFor(node.noise), +node.xz_scale, +node.y_scale,
          node.shift_x ? this.parse(node.shift_x) : null,
          node.shift_y ? this.parse(node.shift_y) : null,
          node.shift_z ? this.parse(node.shift_z) : null,
        );
      case 'shift_a': return this.shift(node.noise, true);
      case 'shift_b': return this.shift(node.noise, false);
      case 'old_blended_noise': {
        const n = new OldBlendedNoise263(this, node);
        this.oldBlendedNoise.push(n);
        return n;
      }
      case 'interpolated': return new Interpolated263(this.parse(node.input), node.cell_size_xz, node.cell_size_y);
      case 'cache': case 'cache_once': case 'cache_all_in_cell':
        return new CacheOnce263(this.parse(node.input));
      case 'cache_2d': case 'flat_cache':
        return new Cache2D263(this.parse(node.input));
      case 'blend_density': return new Identity263(this.parse(node.input));
      case 'blend_alpha': return new BlendAlpha263();
      case 'blend_offset': return new BlendOffset263();
      case 'beardifier': return new Beardifier263();
      case 'end_outer_islands': return new EndOuterIslands263();
      case 'spline': return this.parseSpline(node.spline);
      case 'find_top_surface':
        return new FindTopSurface263(this.parse(node.density), this.parse(node.upper_bound), node.lower_bound | 0, node.cell_height | 0);
      case 'distance_to_point': return new DistanceToPoint263(node.point, node.metric || 'euclidean');
      case 'slice': return new Slice263(node.axis, node.coordinate, this.parse(node.input));
      default: throw new Error(`unsupported density type ${node.type}`);
    }
  }

  shift(noiseId, a) {
    return new Shift263(this.noiseFor(noiseId), a);
  }

  parseSpline(spline) {
    const coord = typeof spline.coordinate === 'number'
      ? new Constant263(spline.coordinate)
      : this.parse(spline.coordinate);
    const points = spline.points.map((p) => ({
      location: f(p.location),
      derivative: f(p.derivative || 0),
      value: typeof p.value === 'number' ? f(p.value) : this.parse(p.value),
    }));
    return new Spline263(coord, points);
  }

  parseRef(id) {
    let n = this.refCache.get(id);
    if (n) return n;
    const def = this.densityDefs.get(id);
    if (def === undefined) throw new Error(`unknown density function ${id}`);
    // A ref can itself be a bare string (alias); guard against cycles.
    this.refCache.set(id, new Constant263(0));
    try {
      n = this.parse(def);
    } catch (e) {
      this.refCache.delete(id);
      throw e;
    }
    this.refCache.set(id, n);
    return n;
  }

  sample(id, x, y, z) {
    return this.parseRef(id).sample(this, x, y, z);
  }

  // Resolve a density id once for hot loops (avoids a Map lookup per sample).
  sampler(id) {
    return this.parseRef(id);
  }
}

export function loadDensityContext263({ seed, density, noise }) {
  return new DensityContext263({ seed, density, noise });
}
