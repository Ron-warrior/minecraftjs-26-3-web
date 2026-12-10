// Vanilla 1.8.9 base terrain (ChunkProviderGenerate density pass) — exact port.
//
// Covers setBlocksInChunk + func_147423_a + the bedrock slice of
// generateBiomeTerrain, i.e. stone / water / air / bedrock only. Surface
// top/filler (replaceBlocksForBiome per-biome part), carvers, ores,
// decorators and structures are G4.
//
// Sources (all read verbatim):
//   external/mcp/1.8.8/gen/ChunkProviderGenerate.java  (density + trilinear +
//     per-chunk rand seed + sea level; init order + octave counts)
//   external/mcp/1.8.8/gen/NoiseGeneratorImproved.java (Perlin lattice, verbatim)
//   external/mcp/1.8.8/gen/NoiseGeneratorOctaves.java   (octave loop, verbatim,
//     including the 2D bouncer DROPPING the depth exponent arg)
//   external/mcp/1.8.8/util/MathHelper.java            (floor_double_long,
//     denormalizeClamp)
//   external/mcp/1.8.8/world/gen/ChunkProviderSettings.java (all defaults)
//   external/mcp/1.8.8/biome/BiomeGenBase.java          (height tables +
//     bedrock loop in generateBiomeTerrain:449-532)
//   external/mcp/1.8.8/world/biome/BiomeGenMutated.java (mutants: +0.1/+0.2)
//
// Float discipline (load-bearing for exactness): every Java `float`
// intermediate is rounded per-op with Math.fround (helper f()). Java
// evaluates float expressions left-to-right rounding after EVERY op, so
// e.g. `f2 = f2 * 0.9F + 0.1F` is f(f(f2*f(0.9)) + f(0.1)). Doubles are
// plain JS numbers. Settings/biome heights are stored as fround(x) so a
// float->double widen carries the exact float bit pattern.
//
// G4a surface (replaceBlocksForBiome + per-biome genTerrainBlocks): exact
// ports (see the "G4a surface" section below). NoiseGeneratorSimplex/
// Perlin are real; bedrock draws inline in the column loop exactly like
// vanilla (sand columns consume the extra nextInt(4) sandstone draw).
// Fixed alongside: jrandom.nextInt bound path is now vanilla-exact.

// G2 gates (biome input): bits6 = 0x2ee07b66, bits10 = 0x70f9ac07
// (external/remote vanilla-gen notes (gates-F3.json)). Biome 161 slot IS filled in 1.8
// (BiomeGenBase.java:615 megaTaiga.createMutatedBiome(161)); its heights
// are base megaTaiga (0.2,0.2) + mutation offset = (0.3,0.4).

import { JavaRandom } from '../../util/jrandom.js';
import { mcrsSync } from '../../../mcrs/loader.js';

// Java float op: round the result of every float operation.
const f = (x) => Math.fround(x);

// Reinterpret low 64 bits as signed without BigInt.asIntN64 (older engines).
function asISigned64(u) {
  u &= (1n << 64n) - 1n;
  return u >= (1n << 63n) ? u - (1n << 64n) : u;
}

// ---------------------------------------------------------------------------
// Block states (id<<4|meta, matching the worldgen.js sections contract)
// ---------------------------------------------------------------------------
export const ST_STONE = 1 << 4;    // 16
export const ST_WATER = 9 << 4;    // 144 (still water; lava oceans off by default)
export const ST_BEDROCK = 7 << 4;  // 112
export const ST_AIR = 0;

// ---------------------------------------------------------------------------
// NoiseGeneratorImproved — verbatim port of 1.8.8 MCP
// ---------------------------------------------------------------------------
const GRAD_X = [1,-1,1,-1,1,-1,1,-1,0,0,0,0,1,0,-1,0];
const GRAD_Y = [1,1,-1,-1,0,0,0,0,1,-1,1,-1,1,-1,1,-1];
const GRAD_Z = [0,0,0,0,1,1,-1,-1,1,1,-1,-1,0,1,0,-1];
const GRAD_2X = [1,-1,1,-1,1,-1,1,-1,0,0,0,0,1,0,-1,0];
const GRAD_2Z = [0,0,0,0,1,1,-1,-1,1,1,-1,-1,0,1,0,-1];

export class NoiseGeneratorImproved {
  constructor(rand) {
    this.permutations = new Int32Array(512);
    this.xCoord = rand.nextDouble() * 256.0;
    this.yCoord = rand.nextDouble() * 256.0;
    this.zCoord = rand.nextDouble() * 256.0;
    for (let ii = 0; ii < 256; ++ii) this.permutations[ii] = ii;
    for (let l = 0; l < 256; ++l) {
      const j = rand.nextInt(256 - l) + l;
      const k = this.permutations[l];
      this.permutations[l] = this.permutations[j];
      this.permutations[j] = k;
      this.permutations[l + 256] = this.permutations[l];
    }
  }
  lerp(a, b, c) { return b + a * (c - b); }
  // func_76309_a: 2D gradient (fields h/i)
  grad2(idx, x, z) {
    const i = idx & 15;
    return GRAD_2X[i] * x + GRAD_2Z[i] * z;
  }
  grad(idx, x, y, z) {
    const i = idx & 15;
    return GRAD_X[i] * x + GRAD_Y[i] * y + GRAD_Z[i] * z;
  }
  populateNoiseArray(a, xOff, yOff, zOff, xSize, ySize, zSize,
      xScale, yScale, zScale, noiseScale) {
    // Fast path: mcrs imp_populate2d/3d, bit-identical (same op order).
    try {
      const m = mcrsSync();
      if (m && m.impl === 'wasm' && a && typeof a.set === 'function' &&
          a instanceof Float64Array) {
        let rc = -1;
        if (ySize === 1) {
          rc = m.impPopulate2d(this.permutations, this.xCoord, this.yCoord, this.zCoord,
            a, xOff, zOff, xSize, zSize, xScale, zScale, noiseScale);
        } else {
          rc = m.impPopulate3d(this.permutations, this.xCoord, this.yCoord, this.zCoord,
            a, xOff, yOff, zOff, xSize, ySize, zSize, xScale, yScale, zScale, noiseScale);
        }
        if (rc === 0) return;
      }
    } catch {}
    const perm = this.permutations;
    if (ySize === 1) {
      let i5 = 0, j5 = 0, j = 0, k5 = 0, d14 = 0.0, d15 = 0.0, l5 = 0;
      const d16 = 1.0 / noiseScale;
      for (let j2 = 0; j2 < xSize; ++j2) {
        let d17 = xOff + j2 * xScale + this.xCoord;
        let i6 = Math.trunc(d17);
        if (d17 < i6) --i6;
        const k2 = i6 & 255;
        d17 = d17 - i6;
        const d18 = d17 * d17 * d17 * (d17 * (d17 * 6.0 - 15.0) + 10.0);
        for (let j6 = 0; j6 < zSize; ++j6) {
          let d19 = zOff + j6 * zScale + this.zCoord;
          let k6 = Math.trunc(d19);
          if (d19 < k6) --k6;
          const l6 = k6 & 255;
          d19 = d19 - k6;
          const d20 = d19 * d19 * d19 * (d19 * (d19 * 6.0 - 15.0) + 10.0);
          i5 = perm[k2] + 0;
          j5 = perm[i5] + l6;
          j = perm[k2 + 1] + 0;
          k5 = perm[j] + l6;
          d14 = this.lerp(d18, this.grad2(perm[j5], d17, d19),
            this.grad(perm[k5], d17 - 1.0, 0.0, d19));
          d15 = this.lerp(d18, this.grad(perm[j5 + 1], d17, 0.0, d19 - 1.0),
            this.grad(perm[k5 + 1], d17 - 1.0, 0.0, d19 - 1.0));
          const d21 = this.lerp(d20, d14, d15);
          const i7 = l5++;
          a[i7] += d21 * d16;
        }
      }
    } else {
      let i = 0;
      const d0 = 1.0 / noiseScale;
      let k = -1, l = 0, i1 = 0, j1 = 0, k1 = 0, l1 = 0, i2 = 0;
      let d1 = 0.0, d2 = 0.0, d3 = 0.0, d4 = 0.0;
      for (let l2 = 0; l2 < xSize; ++l2) {
        let d5 = xOff + l2 * xScale + this.xCoord;
        let i3 = Math.trunc(d5);
        if (d5 < i3) --i3;
        const j3 = i3 & 255;
        d5 = d5 - i3;
        const d6 = d5 * d5 * d5 * (d5 * (d5 * 6.0 - 15.0) + 10.0);
        for (let k3 = 0; k3 < zSize; ++k3) {
          let d7 = zOff + k3 * zScale + this.zCoord;
          let l3 = Math.trunc(d7);
          if (d7 < l3) --l3;
          const i4 = l3 & 255;
          d7 = d7 - l3;
          const d8 = d7 * d7 * d7 * (d7 * (d7 * 6.0 - 15.0) + 10.0);
          for (let j4 = 0; j4 < ySize; ++j4) {
            let d9 = yOff + j4 * yScale + this.yCoord;
            let k4 = Math.trunc(d9);
            if (d9 < k4) --k4;
            const l4 = k4 & 255;
            d9 = d9 - k4;
            const d10 = d9 * d9 * d9 * (d9 * (d9 * 6.0 - 15.0) + 10.0);
            if (j4 === 0 || l4 !== k) {
              k = l4;
              l = perm[j3] + l4;
              i1 = perm[l] + i4;
              j1 = perm[l + 1] + i4;
              k1 = perm[j3 + 1] + l4;
              l1 = perm[k1] + i4;
              i2 = perm[k1 + 1] + i4;
              d1 = this.lerp(d6, this.grad(perm[i1], d5, d9, d7),
                this.grad(perm[l1], d5 - 1.0, d9, d7));
              d2 = this.lerp(d6, this.grad(perm[j1], d5, d9 - 1.0, d7),
                this.grad(perm[i2], d5 - 1.0, d9 - 1.0, d7));
              d3 = this.lerp(d6, this.grad(perm[i1 + 1], d5, d9, d7 - 1.0),
                this.grad(perm[l1 + 1], d5 - 1.0, d9, d7 - 1.0));
              d4 = this.lerp(d6, this.grad(perm[j1 + 1], d5, d9 - 1.0, d7 - 1.0),
                this.grad(perm[i2 + 1], d5 - 1.0, d9 - 1.0, d7 - 1.0));
            }
            const d11 = this.lerp(d10, d1, d2);
            const d12 = this.lerp(d10, d3, d4);
            const d13 = this.lerp(d8, d11, d12);
            const j7 = i++;
            a[j7] += d13 * d0;
          }
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// NoiseGeneratorOctaves — verbatim port of 1.8.8 MCP
// ---------------------------------------------------------------------------
export class NoiseGeneratorOctaves {
  constructor(rand, octaves) {
    this.octaves = octaves;
    this.generatorCollection = [];
    for (let i = 0; i < octaves; ++i)
      this.generatorCollection.push(new NoiseGeneratorImproved(rand));
  }
  // Main overload: zero-fills (or allocates) then accumulates octaves.
  generateNoiseOctaves(a, xOff, yOff, zOff, xSize, ySize, zSize,
      xScale, yScale, zScale) {
    if (a == null) a = new Float64Array(xSize * ySize * zSize);
    // Fast path: one fused mcrs call per stream (perms uploaded once, out
    // copied back once) instead of one crossing per octave.
    try {
      const m = mcrsSync();
      if (m && m.impl === 'wasm' && a instanceof Float64Array) {
        let rc = -1;
        if (ySize === 1) {
          rc = m.impOctaves2d(this.generatorCollection, a, xOff, zOff,
            xSize, zSize, xScale, zScale);
        } else {
          rc = m.impOctaves3d(this.generatorCollection, a, xOff, yOff, zOff,
            xSize, ySize, zSize, xScale, yScale, zScale);
        }
        if (rc === 0) return a;
      }
    } catch {}
    a.fill(0);
    let d3 = 1.0;
    for (let jj = 0; jj < this.octaves; ++jj) {
      const d0 = xOff * d3 * xScale;
      const d1 = yOff * d3 * yScale;
      const d2 = zOff * d3 * zScale;
      // MathHelper.floor_double_long
      let kk = Math.floor(d0), ll = Math.floor(d2);
      let r0 = d0 - kk, r2 = d2 - ll;
      kk = kk % 16777216; ll = ll % 16777216;
      r0 = r0 + kk; r2 = r2 + ll;
      this.generatorCollection[jj].populateNoiseArray(a, r0, d1, r2,
        xSize, ySize, zSize, xScale * d3, yScale * d3, zScale * d3, d3);
      d3 /= 2.0;
    }
    return a;
  }
  // 2D bouncer — NOTE it drops the depth-exponent arg, exactly like vanilla.
  generateNoiseOctaves2D(a, xOff, zOff, xSize, zSize, xScale, zScale) {
    return this.generateNoiseOctaves(a, xOff, 10, zOff, xSize, 1, zSize,
      xScale, 1.0, zScale);
  }
}

// ---------------------------------------------------------------------------
// NoiseGeneratorSimplex — verbatim port of 1.8 MCP NoiseGeneratorSimplex
// (single-point func_151605_a + grid-add func_151606_a; the single-point
// form ignores the xo/yo offsets exactly like vanilla)
// ---------------------------------------------------------------------------
const SX_F2 = 0.5 * (Math.sqrt(3.0) - 1.0);
const SX_G2 = (3.0 - Math.sqrt(3.0)) / 6.0;
const SX_GRAD = [[1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],[1,0,1],[-1,0,1],
  [1,0,-1],[-1,0,-1],[0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]];

export class NoiseGeneratorSimplex {
  constructor(rand) {
    this.perm = new Int32Array(512);
    this.xo = rand.nextDouble() * 256.0;
    this.yo = rand.nextDouble() * 256.0;
    this.zo = rand.nextDouble() * 256.0;
    for (let i = 0; i < 256; this.perm[i] = i++) void 0;
    for (let l = 0; l < 256; ++l) {
      const jj = rand.nextInt(256 - l) + l;
      const k = this.perm[l];
      this.perm[l] = this.perm[jj];
      this.perm[jj] = k;
      this.perm[l + 256] = this.perm[l];
    }
  }
  static _fl(n) { return n > 0.0 ? Math.trunc(n) : Math.trunc(n) - 1; }
  static _dot(g, x, y) { return g[0] * x + g[1] * y; }
  // func_151605_a
  single(xin, zin) {
    try {
      const m = mcrsSync();
      if (m && m.impl === 'wasm') return m.sxSingle(this.perm, xin, zin);
    } catch {}
    const perm = this.perm;
    const d4 = (xin + zin) * SX_F2;
    const i = NoiseGeneratorSimplex._fl(xin + d4);
    const j = NoiseGeneratorSimplex._fl(zin + d4);
    const d6 = (i + j) * SX_G2;
    const d9 = xin - (i - d6), d10 = zin - (j - d6);
    let k, l;
    if (d9 > d10) { k = 1; l = 0; } else { k = 0; l = 1; }
    const d11 = d9 - k + SX_G2, d12 = d10 - l + SX_G2;
    const d13 = d9 - 1.0 + 2.0 * SX_G2, d14 = d10 - 1.0 + 2.0 * SX_G2;
    const i1 = i & 255, j1 = j & 255;
    const k1 = perm[i1 + perm[j1]] % 12;
    const l1 = perm[i1 + k + perm[j1 + l]] % 12;
    const i2 = perm[i1 + 1 + perm[j1 + 1]] % 12;
    let d0, d1, d2;
    let t = 0.5 - d9 * d9 - d10 * d10;
    if (t < 0.0) d0 = 0.0;
    else { t *= t; d0 = t * t * NoiseGeneratorSimplex._dot(SX_GRAD[k1], d9, d10); }
    t = 0.5 - d11 * d11 - d12 * d12;
    if (t < 0.0) d1 = 0.0;
    else { t *= t; d1 = t * t * NoiseGeneratorSimplex._dot(SX_GRAD[l1], d11, d12); }
    t = 0.5 - d13 * d13 - d14 * d14;
    if (t < 0.0) d2 = 0.0;
    else { t *= t; d2 = t * t * NoiseGeneratorSimplex._dot(SX_GRAD[i2], d13, d14); }
    return 70.0 * (d0 + d1 + d2);
  }
  // func_151606_a: accumulate the grid (xOff,zOff is the corner, xSize*zSize)
  addGrid(a, xOff, zOff, xSize, zSize, xScale, zScale, amp) {
    try {
      const m = mcrsSync();
      if (m && m.impl === 'wasm' && a && typeof a.set === 'function' &&
          a instanceof Float64Array) {
        const rc = m.sxAddgrid(this.perm, this.xo, this.yo, a, xOff, zOff,
          xSize, zSize, xScale, zScale, amp);
        if (rc === 0) return;
      }
    } catch {}
    const perm = this.perm;
    let i = 0;
    for (let j = 0; j < zSize; ++j) {
      const d0 = (zOff + j) * zScale + this.yo;
      for (let k = 0; k < xSize; ++k) {
        const d1 = (xOff + k) * xScale + this.xo;
        const d5 = (d1 + d0) * SX_F2;
        const l = NoiseGeneratorSimplex._fl(d1 + d5);
        const i1 = NoiseGeneratorSimplex._fl(d0 + d5);
        const d6 = (l + i1) * SX_G2;
        const d9 = d1 - (l - d6), d10 = d0 - (i1 - d6);
        let j1, k1;
        if (d9 > d10) { j1 = 1; k1 = 0; } else { j1 = 0; k1 = 1; }
        const d11 = d9 - j1 + SX_G2, d12 = d10 - k1 + SX_G2;
        const d13 = d9 - 1.0 + 2.0 * SX_G2, d14 = d10 - 1.0 + 2.0 * SX_G2;
        const l1 = l & 255, i2 = i1 & 255;
        const j2 = perm[l1 + perm[i2]] % 12;
        const k2 = perm[l1 + j1 + perm[i2 + k1]] % 12;
        const l2 = perm[l1 + 1 + perm[i2 + 1]] % 12;
        let d2, d3, d4;
        let t = 0.5 - d9 * d9 - d10 * d10;
        if (t < 0.0) d2 = 0.0;
        else { t *= t; d2 = t * t * NoiseGeneratorSimplex._dot(SX_GRAD[j2], d9, d10); }
        t = 0.5 - d11 * d11 - d12 * d12;
        if (t < 0.0) d3 = 0.0;
        else { t *= t; d3 = t * t * NoiseGeneratorSimplex._dot(SX_GRAD[k2], d11, d12); }
        t = 0.5 - d13 * d13 - d14 * d14;
        if (t < 0.0) d4 = 0.0;
        else { t *= t; d4 = t * t * NoiseGeneratorSimplex._dot(SX_GRAD[l2], d13, d14); }
        a[i++] += 70.0 * (d2 + d3 + d4) * amp;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// NoiseGeneratorPerlin — verbatim port (func_151601_a single-point,
// func_151599_a/151600_a 2D region; the region exponent defaults to 1.0)
// ---------------------------------------------------------------------------
export class NoiseGeneratorPerlin {
  constructor(rand, levels) {
    this.levels = levels;
    this.simps = [];
    for (let i = 0; i < levels; ++i) this.simps.push(new NoiseGeneratorSimplex(rand));
  }
  single(x, z) {
    let d0 = 0.0, d1 = 1.0;
    for (let i = 0; i < this.levels; ++i) {
      d0 += this.simps[i].single(x * d1, z * d1) / d1;
      d1 /= 2.0;
    }
    return d0;
  }
  region(a, x, z, xSize, zSize, xScale, zScale, exp) {
    const e = (exp === undefined) ? 1.0 : exp;
    if (a == null || a.length < xSize * zSize) a = new Float64Array(xSize * zSize);
    // Fast path: one fused mcrs call per region instead of one per level.
    try {
      const m = mcrsSync();
      if (m && m.impl === 'wasm' && a instanceof Float64Array) {
        const rc = m.sxPerlinRegion(this.simps, a, x, z, xSize, zSize,
          xScale, zScale, e);
        if (rc === 0) return a;
      }
    } catch {}
    a.fill(0);
    let d0 = 1.0, d1 = 1.0;
    for (let j = 0; j < this.levels; ++j) {
      this.simps[j].addGrid(a, x, z, xSize, zSize, xScale * d0 * d1, zScale * d0 * d1, 0.55 / d1);
      d0 *= e;
      d1 *= 0.5;
    }
    return a;
  }
}

// ---------------------------------------------------------------------------
// ChunkProviderSettings defaults — verbatim (Factory.func_177863_a)
// ---------------------------------------------------------------------------
export function defaultSettings() {
  return {
    coordinateScale: f(684.412), heightScale: f(684.412),
    upperLimitScale: f(512.0), lowerLimitScale: f(512.0),
    depthNoiseScaleX: f(200.0), depthNoiseScaleZ: f(200.0),
    depthNoiseScaleExponent: f(0.5),
    mainNoiseScaleX: f(80.0), mainNoiseScaleY: f(160.0), mainNoiseScaleZ: f(80.0),
    baseSize: f(8.5), stretchY: f(12.0),
    biomeDepthWeight: f(1.0), biomeDepthOffset: f(0.0),
    biomeScaleWeight: f(1.0), biomeScaleOffset: f(0.0),
    seaLevel: 63,
  };
}

// ---------------------------------------------------------------------------
// Biome heights (minHeight, maxHeight) — from BiomeGenBase height_* constants
// + per-biome setHeight calls; mutants = base + (0.1, 0.2) per
// BiomeGenMutated.<init>. All stored fround'ed. 161 = base megaTaiga (0.2,
// 0.2) -> (0.3, 0.4) via createMutatedBiome(161).
// ---------------------------------------------------------------------------
const H_DEFAULT = [f(0.1), f(0.2)];
const H = {
  0: [f(-1.0), f(0.1)], 1: H_DEFAULT, 2: [f(0.125), f(0.05)],
  3: [f(1.0), f(0.5)], 4: H_DEFAULT, 5: [f(0.2), f(0.2)],
  6: [f(-0.2), f(0.1)], 7: [f(-0.5), f(0.0)], 8: H_DEFAULT, 9: H_DEFAULT,
  10: [f(-1.0), f(0.1)], 11: [f(-0.5), f(0.0)], 12: [f(0.125), f(0.05)],
  13: [f(0.45), f(0.3)], 14: [f(0.2), f(0.3)], 15: [f(0.0), f(0.025)],
  16: [f(0.0), f(0.025)], 17: [f(0.45), f(0.3)], 18: [f(0.45), f(0.3)],
  19: [f(0.45), f(0.3)], 20: [f(0.8), f(0.3)], 21: H_DEFAULT,
  22: [f(0.45), f(0.3)], 23: H_DEFAULT, 24: [f(-1.8), f(0.1)],
  25: [f(0.1), f(0.8)], 26: [f(0.0), f(0.025)], 27: H_DEFAULT,
  28: [f(0.45), f(0.3)], 29: H_DEFAULT, 30: [f(0.2), f(0.2)],
  31: [f(0.45), f(0.3)], 32: [f(0.2), f(0.2)], 33: [f(0.45), f(0.3)],
  34: [f(1.0), f(0.5)], 35: [f(0.125), f(0.05)], 36: [f(1.5), f(0.025)],
  37: H_DEFAULT, 38: [f(1.5), f(0.025)], 39: [f(1.5), f(0.025)],
};
const MUTATED = new Set([129,130,131,132,133,134,140,149,151,155,156,157,
  158,160,161,162,163,164,165,166,167]);
export function biomeHeight(id) {
  if (id === 161) {
    // Vanilla 1.8 slot 161 = megaTaiga.createMutatedBiome(161): receiver is
    // megaTaiga (ID 32, MidPlains 0.2/0.2), NOT megaTaigaHills (33). So the
    // base is H[32], not H[161-128]=H[33] like every other mutant.
    return [f(H[32][0] + f(0.1)), f(H[32][1] + f(0.2))];
  }
  if (MUTATED.has(id)) {
    const b = H[id - 128] || H_DEFAULT;
    return [f(b[0] + f(0.1)), f(b[1] + f(0.2))];
  }
  return H[id] || H_DEFAULT;
}

function denormalizeClamp(v0, v1, t) {
  return t < 0.0 ? v0 : (t > 1.0 ? v1 : v0 + (v1 - v0) * t);
}

// ---------------------------------------------------------------------------
// G4a surface (replaceBlocksForBiome + per-biome genTerrainBlocks) — exact
// ports of 1.8 MCP (sources in external/mcp-nms/):
//   BiomeGenBase.generateBiomeTerrain (base top-down loop, ice-underwater,
//     underwater-gravel, sand->sandstone rules)
//   BiomeGenHills/BiomeGenTaiga genTerrainBlocks, BiomeGenSavanna.Mutated
//     (ids 163/164), BiomeGenSwamp genTerrainBlocks (water-level pre-pass),
//   BiomeGenMesa genTerrainBlocks + func_150619_a bands + func_180629_a.
// Vanilla quirks replicated literally:
//   - replaceBlocksForBiome loops i-outer/j-inner with a TRANSPOSED biome +
//     stoneNoise fetch (biomeGens[j+i*16]) and transposed primer writes
//     (setBlockState(z&15, y, x&15)); the world x/z args stay untransposed.
//   - Mesa func_180629_a samples band noise at (x/512, x/512): z is unused.
//   - Mesa sub-sea fill is always water (no ice check); the base loop
//     freezes to ice when the column biome's base temperature is < 0.15.
//   - BiomeGenHills/Taiga/SavannaM mutate the instance top/filler fields per
//     column; here they are plain locals reset per column (same values).
// Block states are id<<4|meta, matching the sections contract.
// ---------------------------------------------------------------------------
const ST_GRASS = 2 << 4;
const ST_DIRT = 3 << 4;
const ST_DIRT_COARSE = (3 << 4) | 1;
const ST_DIRT_PODZOL = (3 << 4) | 2;
const ST_SAND = 12 << 4;
const ST_RED_SAND = (12 << 4) | 1;
const ST_SANDSTONE = 24 << 4;
const ST_RED_SANDSTONE = 179 << 4;
const ST_GRAVEL = 13 << 4;
const ST_HARD_CLAY = 172 << 4;
const ST_STAIN_CLAY = 159 << 4;
const ST_CLAY_ORANGE = (159 << 4) | 1;
const ST_CLAY_YELLOW = (159 << 4) | 4;
const ST_CLAY_SILVER = (159 << 4) | 8;
const ST_CLAY_BROWN = (159 << 4) | 12;
const ST_CLAY_RED = (159 << 4) | 14;
const ST_ICE = 79 << 4;
const ST_SNOW = 78 << 4;
const ST_LILY = 111 << 4;
const ST_MYCEL = 110 << 4;

// Static biome noises (BiomeGenBase static init: seeds 1234 / 2345, 1 octave).
const temperatureNoise = new NoiseGeneratorPerlin(new JavaRandom(1234), 1);
export const grassNoise = new NoiseGeneratorPerlin(new JavaRandom(2345), 1);

// Base temperatures (only the < 0.15 set matters for surface: ice vs water).
const TEMP_COLD = new Map([
  [10, 0.0], [11, 0.0], [12, 0.0], [13, 0.0], [140, 0.0],
  [26, 0.05], [30, -0.5], [31, -0.5], [158, -0.5], [159, -0.5],
]);
function baseTempOf(b) {
  const c = TEMP_COLD.get(b);
  return (c === undefined) ? 0.5 : c;
}
// getFloatTemperature for y <= 64 is just the base temperature (the only
// case the surface loop queries: y < seaLevel = 63).
function floatTempAt(wx, y, wz, biome) {
  const t = f(baseTempOf(biome));
  if (y > 64) {
    const q = f(temperatureNoise.single(wx / 8.0, wz / 8.0) * 4.0);
    const s = f(f(q + f(y)) - f(64.0));
    return f(t - f(f(s * f(0.05)) / f(30.0)));
  }
  return t;
}

function topOf(biome) {
  switch (biome) {
    case 2: case 17: case 16: case 26: return ST_SAND;
    case 25: return ST_STONE;
    case 140: return ST_SNOW;
    case 14: case 15: return ST_MYCEL;
    case 37: case 38: case 39: case 165: return ST_RED_SAND;
    default: return ST_GRASS;
  }
}
function fillOf(biome) {
  switch (biome) {
    case 2: case 17: case 16: case 26: return ST_SAND;
    case 25: return ST_STONE;
    case 37: case 38: case 39: case 165: return ST_STAIN_CLAY;
    default: return ST_DIRT;
  }
}
// Hills kind: 3 -> 0, 20/34 -> 1, mutants 131/162 -> 2.
const HILLS_KIND = new Map([[3, 0], [20, 1], [34, 1], [131, 2], [162, 2]]);
const MEGA_SET = new Set([32, 33, 160, 161]);
const SAVANNAM_SET = new Set([163, 164]);
const MESA_SET = new Set([37, 38, 39, 165]);

// Mesa band table + E/F/G perlins, built once per world seed (vanilla caches
// on first genTerrainBlocks call when the seed differs).
function buildMesa(seedBig) {
  const rb = new JavaRandom(seedBig);
  const pg = new NoiseGeneratorPerlin(rb, 1);
  const bands = new Array(64).fill(ST_HARD_CLAY);
  for (let l1 = 0; l1 < 64;) {
    l1 += rb.nextInt(5) + 1;
    if (l1 < 64) bands[l1] = ST_CLAY_ORANGE;
  }
  let n = rb.nextInt(4) + 2;
  for (let i = 0; i < n; ++i) {
    const cnt = rb.nextInt(3) + 1, k = rb.nextInt(64);
    for (let l = 0; k + l < 64 && l < cnt; ++l) bands[k + l] = ST_CLAY_YELLOW;
  }
  n = rb.nextInt(4) + 2;
  for (let i = 0; i < n; ++i) {
    const cnt = rb.nextInt(3) + 2, k = rb.nextInt(64);
    for (let l = 0; k + l < 64 && l < cnt; ++l) bands[k + l] = ST_CLAY_BROWN;
  }
  n = rb.nextInt(4) + 2;
  for (let i = 0; i < n; ++i) {
    const cnt = rb.nextInt(3) + 1, k = rb.nextInt(64);
    for (let l = 0; k + l < 64 && l < cnt; ++l) bands[k + l] = ST_CLAY_RED;
  }
  n = rb.nextInt(3) + 3;
  let j4 = 0;
  for (let i = 0; i < n; ++i) {
    j4 += rb.nextInt(16) + 4;
    for (let k = 0; j4 + k < 64 && k < 1; ++k) {
      bands[j4 + k] = ST_STAIN_CLAY;
      if (j4 + k > 1 && rb.nextBoolean()) bands[j4 + k - 1] = ST_CLAY_SILVER;
      if (j4 + k < 63 && rb.nextBoolean()) bands[j4 + k + 1] = ST_CLAY_SILVER;
    }
  }
  const re = new JavaRandom(seedBig);
  return {
    bands, pg,
    pe4: new NoiseGeneratorPerlin(re, 4),
    pf1: new NoiseGeneratorPerlin(re, 1),
  };
}
function mesaBandAt(ms, wx, y) {
  const sh = Math.floor(ms.pg.single(wx / 512.0, wx / 512.0) * 2.0 + 0.5);
  return ms.bands[(((y + sh + 64) % 64) + 64) % 64];
}

// Base-loop single column (BiomeGenBase.generateBiomeTerrain, primer-local
// px/pz already transposed by the caller).
function baseColumn(out, crand, wx, wz, px, pz, biome, noise, sea) {
  const cell = (x, y, z) => out[(y << 8) | (z << 4) | x];
  const setC = (x, y, z, v) => { out[(y << 8) | ((z & 15) << 4) | (x & 15)] = v; };
  // Highest non-air cell in this column (the precipitation-height scan in
  // freezeFast only needs to walk down from here; carvers run later and can
  // only remove blocks, so this stays a safe upper bound).
  let topY = 0;
  let top = topOf(biome), fill = fillOf(biome);
  const hk = HILLS_KIND.get(biome);
  if (hk !== undefined) {
    top = ST_GRASS; fill = ST_DIRT;
    if ((noise < -1.0 || noise > 2.0) && hk === 2) { top = ST_GRAVEL; fill = ST_GRAVEL; }
    else if (noise > 1.0 && hk !== 1) { top = ST_STONE; fill = ST_STONE; }
  } else if (MEGA_SET.has(biome)) {
    top = ST_GRASS; fill = ST_DIRT;
    if (noise > 1.75) top = ST_DIRT_COARSE;
    else if (noise > -0.95) top = ST_DIRT_PODZOL;
  } else if (SAVANNAM_SET.has(biome)) {
    top = ST_GRASS; fill = ST_DIRT;
    if (noise > 1.75) { top = ST_STONE; fill = ST_STONE; }
    else if (noise > -0.5) top = ST_DIRT_COARSE;
  }
  const k = Math.trunc(noise / 3.0 + 3.0 + crand.nextDouble() * 0.25);
  let topState = top, fillState = fill, depth = -1;
  for (let y = 255; y >= 0; --y) {
    if (y <= crand.nextInt(5)) { setC(px, y, pz, ST_BEDROCK); continue; }
    const c = cell(px, y, pz);
    if (c === ST_AIR) { depth = -1; continue; }
    if (y > topY) topY = y;
    if (c !== ST_STONE) continue;
    if (depth === -1) {
      if (k <= 0) { topState = null; fillState = ST_STONE; }
      else if (y >= sea - 4 && y <= sea + 1) { topState = top; fillState = fill; }
      if (y < sea && (topState === null || topState === ST_AIR)) {
        topState = floatTempAt(wx, y, wz, biome) < 0.15 ? ST_ICE : ST_WATER;
      }
      depth = k;
      if (y >= sea - 1) { if (topState !== null) setC(px, y, pz, topState); }
      else if (y < sea - 7 - k) {
        topState = null; fillState = ST_STONE;
        setC(px, y, pz, ST_GRAVEL);
      } else setC(px, y, pz, fillState);
    } else if (depth > 0) {
      --depth;
      setC(px, y, pz, fillState);
      if (depth === 0 && (fillState >> 4) === 12) {
        depth = crand.nextInt(4) + Math.max(0, y - 63);
        fillState = ((fillState & 15) === 1) ? ST_RED_SANDSTONE : ST_SANDSTONE;
      }
    }
  }
  return topY;
}

// Mesa single column (BiomeGenMesa.genTerrainBlocks).
function mesaColumn(out, crand, wx, wz, px, pz, biome, noise, sea, ms) {
  const cell = (x, y, z) => out[(y << 8) | (z << 4) | x];
  let topY = 0;
  const setC = (x, y, z, v) => {
    out[(y << 8) | ((z & 15) << 4) | (x & 15)] = v;
    if (v && y > topY) topY = y; // mesa can raise terrain (hardened-clay dome)
  };
  const isF = (biome === 38);
  let d4 = 0.0;
  if (biome === 165) {
    const ix = (wx & -16) + (wz & 15);
    const jz = (wz & -16) + (wx & 15);
    const d0 = Math.min(Math.abs(noise), ms.pe4.single(ix * 0.25, jz * 0.25));
    if (d0 > 0.0) {
      const d2 = Math.abs(ms.pf1.single(ix * 0.001953125, jz * 0.001953125));
      d4 = d0 * d0 * 2.5;
      const d3 = Math.ceil(d2 * 50.0) + 14.0;
      if (d4 > d3) d4 = d3;
      d4 += 64.0;
    }
  }
  const k = Math.trunc(noise / 3.0 + 3.0 + crand.nextDouble() * 0.25);
  const flag = Math.cos(noise / 3.0 * Math.PI) > 0.0;
  let topState = ST_STAIN_CLAY, fillState = ST_STAIN_CLAY, l = -1, flag1 = false;
  for (let y = 255; y >= 0; --y) {
    if (cell(px, y, pz) === ST_AIR && y < Math.trunc(d4)) setC(px, y, pz, ST_STONE);
    if (y <= crand.nextInt(5)) { setC(px, y, pz, ST_BEDROCK); continue; }
    const c = cell(px, y, pz);
    if (c === ST_AIR) { l = -1; continue; }
    if (y > topY) topY = y;
    if (c !== ST_STONE) continue;
    if (l === -1) {
      flag1 = false;
      if (k <= 0) { topState = null; fillState = ST_STONE; }
      else if (y >= sea - 4 && y <= sea + 1) {
        topState = ST_STAIN_CLAY; fillState = ST_STAIN_CLAY;
      }
      if (y < sea && (topState === null || topState === ST_AIR)) topState = ST_WATER;
      l = k + Math.max(0, y - sea);
      if (y < sea - 1) {
        setC(px, y, pz, fillState);
        if ((fillState >> 4) === 159) setC(px, y, pz, ST_CLAY_ORANGE);
      } else if (isF && y > 86 + k * 2) {
        setC(px, y, pz, flag ? ST_DIRT_COARSE : ST_GRASS);
      } else if (y <= sea + 3 + k) {
        setC(px, y, pz, ST_RED_SAND);
        flag1 = true;
      } else {
        let bs;
        if (y >= 64 && y <= 127) bs = flag ? ST_HARD_CLAY : mesaBandAt(ms, wx, y);
        else bs = ST_CLAY_ORANGE;
        setC(px, y, pz, bs);
      }
    } else if (l > 0) {
      --l;
      setC(px, y, pz, flag1 ? ST_CLAY_ORANGE : mesaBandAt(ms, wx, y));
    }
  }
  return topY;
}

// replaceBlocksForBiome: i-outer/j-inner loop, transposed biome + noise
// fetch, transposed primer writes (vanilla `j + i * 16` indexing).
function replaceSurface(out, cx, cz, biomeColAt, stoneArr, crand, mesa, sea) {
  // Per-column highest cell this pass can have filled: the density step
  // already filled water up to sea - 1, columns report their own top, and
  // the mushroom branch can place a lily one above the water line. freezeFast
  // starts its precipitation scan here instead of y=255.
  const tops = new Uint8Array(256).fill(Math.max(0, sea - 1));
  for (let i = 0; i < 16; ++i) {
    for (let j = 0; j < 16; ++j) {
      const wx = cx * 16 + i, wz = cz * 16 + j;
      const biome = biomeColAt(cx * 16 + j, cz * 16 + i);
      const noise = stoneArr[j + i * 16];
      const px = j, pz = i;
      if (biome === 6) {
        const d0 = grassNoise.single(wx * 0.25, wz * 0.25);
        if (d0 > 0.0) {
          for (let y = 255; y >= 0; --y) {
            const c = out[(y << 8) | (pz << 4) | px];
            if (c !== ST_AIR) {
              if (y === sea - 1 && c !== ST_WATER) {
                out[(y << 8) | (pz << 4) | px] = ST_WATER;
                if (d0 < 0.12) {
                  out[((y + 1) << 8) | (pz << 4) | px] = ST_LILY;
                  const bi = (pz << 4) | px;
                  if (y + 1 > tops[bi]) tops[bi] = y + 1;
                }
              }
              break;
            }
          }
        }
      }
      const colTop = MESA_SET.has(biome)
        ? mesaColumn(out, crand, wx, wz, px, pz, biome, noise, sea, mesa)
        : baseColumn(out, crand, wx, wz, px, pz, biome, noise, sea);
      const bi = (pz << 4) | px;
      if (colTop > tops[bi]) tops[bi] = colTop;
    }
  }
  return tops;
}

// ---------------------------------------------------------------------------
// G4b carvers (MapGenCaves + MapGenRavine + MapGenBase.generate) — exact
// ports of 1.8 MCP. Run after replaceSurface in provideChunk order
// (settings.useCaves/useRavines both default true).
// Vanilla mechanics replicated literally:
//   - MapGenBase.generate: range 8; base rand seeded with the world seed,
//     j/k = nextLong x2; per neighbor origin (l,i1): setSeed(l*j ^ i1*k ^
//     worldSeed) then recursiveGenerate. 64-bit long overflow via masking.
//   - Cave rooms (width 1+rand*6) and tunnels (with 1/6 chance of flat
//     pitch, mid-tunnel branching when width>1); ravines (1/50 per origin,
//     width array field_75046_d, vertical scale 3.0 vs cave tunnels 1.0 /
//     rooms 0.5, eligible stone/dirt/grass only, flowing-lava id 10 vs
//     cave stationary-lava id 11).
//   - Water-box scan skips carving near water (ids 8 or 9); sand/gravel
//     carved only when the block above is not water; grass/mycelium cuts
//     re-top exposed dirt with the column biome's topBlock block-default.
//   - MathHelper.sin/cos are the 64K lookup tables (float-narrowed init,
//     fround'ed index math); floor_double is trunc-toward-zero with the
//     negative correction.
// ---------------------------------------------------------------------------
const SIN_TABLE = new Float32Array(65536);
for (let _si = 0; _si < 65536; ++_si) SIN_TABLE[_si] = f(Math.sin(_si * Math.PI * 2.0 / 65536.0));
function mhSin(v) { return SIN_TABLE[Math.trunc(f(v * f(10430.378))) & 65535]; }
function mhCos(v) { return SIN_TABLE[Math.trunc(f(f(v * f(10430.378)) + f(12288.0))) & 65535]; }
function mhFloor(v) { const i = Math.trunc(v); return v < i ? i - 1 : i; }

const ST_LAVA = 11 << 4;
const ST_LAVA_FLOW = 10 << 4;
const CAVE_ALWAYS = new Set([1, 3, 2, 172, 159, 24, 179, 110, 78]);
const RAV_ALWAYS = new Set([1, 3, 2]);
const M64B = (1n << 64n) - 1n;
function seed64(v) {
  let r = BigInt.asUintN(64, v) & M64B;
  if (r >= (1n << 63n)) r -= (1n << 64n);
  return r;
}

function carveEligibleCave(id, aboveId) {
  if (CAVE_ALWAYS.has(id)) return true;
  if (id === 12 || id === 13) return aboveId !== 8 && aboveId !== 9;
  return false;
}

// Cave tunnel dig (MapGenCaves.func_180702_a). Primer-local (x,y,z) are
// used straight (no transpose here). topOfBiome maps world (wx,wz) to the
// biome's topBlock block-default state.
function caveDig(out, rnd, tx, tz, x0, y0, z0, w0, yaw0, pitch0, pStart, pLen, vScale, topOfBiome) {
  const x8 = tx * 16 + 8, z8 = tz * 16 + 8;
  const get = (x, y, z) => out[(y << 8) | (z << 4) | x];
  const set = (x, y, z, v) => { out[(y << 8) | (z << 4) | x] = v; };
  let px = x0, py = y0, pz = z0, w = w0, yaw = yaw0, pitch = pitch0;
  const rndF = () => rnd.nextFloat();
  let len = pLen;
  if (len <= 0) {
    const i = 8 * 16 - 16;
    len = i - rnd.nextInt(i / 4);
  }
  let first = false, start = pStart;
  if (start === -1) { start = Math.trunc(len / 2); first = true; }
  const jb = rnd.nextInt(Math.trunc(len / 2)) + Math.trunc(len / 4);
  let flat = rnd.nextInt(6) === 0;
  let yf = 0.0, pf1 = 0.0;
  for (; start < len; ++start) {
    const d2 = 1.5 + f(f(mhSin(f(f(f(start) * f(Math.PI)) / f(len))) * w) * f(1.0));
    const d3 = d2 * vScale;
    const f2 = mhCos(pitch), f3 = mhSin(pitch);
    px += f(mhCos(yaw) * f2);
    py += f3;
    pz += f(mhSin(yaw) * f2);
    pitch = flat ? f(pitch * f(0.92)) : f(pitch * f(0.7));
    pitch = f(pitch + f(pf1 * f(0.1)));
    yaw = f(yaw + f(yf * f(0.1)));
    pf1 = f(pf1 * f(0.9));
    yf = f(yf * f(0.75));
    pf1 = f(pf1 + f(f(f(rndF() - rndF()) * rndF()) * f(2.0)));
    yf = f(yf + f(f(f(rndF() - rndF()) * rndF()) * f(4.0)));
    if (!first && start === jb && w > 1.0 && len > 0) {
      caveDig(out, rnd, tx, tz, px, py, pz, f(f(rndF() * f(0.5)) + f(0.5)), f(yaw - f(Math.PI / 2)), f(pitch / f(3.0)), start, len, 1.0, topOfBiome);
      caveDig(out, rnd, tx, tz, px, py, pz, f(f(rndF() * f(0.5)) + f(0.5)), f(yaw + f(Math.PI / 2)), f(pitch / f(3.0)), start, len, 1.0, topOfBiome);
      return;
    }
    if (first || rnd.nextInt(4) !== 0) {
      const dx = px - x8, dz = pz - z8, dl = len - start, dr = w + 2.0 + 16.0;
      if (dx * dx + dz * dz - dl * dl > dr * dr) return;
      if (px >= x8 - 16.0 - d2 * 2.0 && pz >= z8 - 16.0 - d2 * 2.0 &&
          px <= x8 + 16.0 + d2 * 2.0 && pz <= z8 + 16.0 + d2 * 2.0) {
        let xA = mhFloor(px - d2) - tx * 16 - 1;
        let xB = mhFloor(px + d2) - tx * 16 + 1;
        let yA = mhFloor(py - d3) - 1;
        let yB = mhFloor(py + d3) + 1;
        let zA = mhFloor(pz - d2) - tz * 16 - 1;
        let zB = mhFloor(pz + d2) - tz * 16 + 1;
        if (xA < 0) xA = 0;
        if (xB > 16) xB = 16;
        if (yA < 1) yA = 1;
        if (yB > 248) yB = 248;
        if (zA < 0) zA = 0;
        if (zB > 16) zB = 16;
        let wet = false;
        for (let j1 = xA; !wet && j1 < xB; ++j1) {
          for (let k1 = zA; !wet && k1 < zB; ++k1) {
            for (let l1 = yB + 1; !wet && l1 >= yA - 1; --l1) {
              if (l1 >= 0 && l1 < 256) {
                const id = get(j1, l1, k1) >> 4;
                if (id === 8 || id === 9) wet = true;
                if (l1 !== yA - 1 && j1 !== xA && j1 !== xB - 1 && k1 !== zA && k1 !== zB - 1) l1 = yA;
              }
            }
          }
        }
        if (!wet) {
          for (let j3 = xA; j3 < xB; ++j3) {
            const d10 = (j3 + tx * 16 + 0.5 - px) / d2;
            for (let i2 = zA; i2 < zB; ++i2) {
              const d8 = (i2 + tz * 16 + 0.5 - pz) / d2;
              if (d10 * d10 + d8 * d8 < 1.0) {
                for (let j2 = yB; j2 > yA; --j2) {
                  const d9 = (j2 - 1 + 0.5 - py) / d3;
                  if (d9 > -0.7 && d10 * d10 + d9 * d9 + d8 * d8 < 1.0) {
                    const cur = get(j3, j2, i2), above = get(j3, j2 + 1, i2);
                    const id = cur >> 4;
                    let grassy = false;
                    if (id === 2 || id === 110) grassy = true;
                    if (carveEligibleCave(id, above >> 4)) {
                      if (j2 - 1 < 10) set(j3, j2, i2, ST_LAVA);
                      else {
                        set(j3, j2, i2, ST_AIR);
                        if ((above >> 4) === 12) {
                          set(j3, j2 + 1, i2, ((above & 15) === 1) ? ST_RED_SANDSTONE : ST_SANDSTONE);
                        }
                        if (grassy && (get(j3, j2 - 1, i2) >> 4) === 3) {
                          set(j3, j2 - 1, i2, topOfBiome(j3 + tx * 16, i2 + tz * 16));
                        }
                      }
                    }
                  }
                }
              }
            }
          }
          if (first) break;
        }
      }
    }
  }
}

// Ravine dig (MapGenRavine.func_180707_a). widths[] is scratch (1024).
function ravineDig(out, rnd, widths, tx, tz, x0, y0, z0, w0, yaw0, pitch0, pStart, pLen, topOfBiome) {
  const x8 = tx * 16 + 8, z8 = tz * 16 + 8;
  const get = (x, y, z) => out[(y << 8) | (z << 4) | x];
  const set = (x, y, z, v) => { out[(y << 8) | (z << 4) | x] = v; };
  let px = x0, py = y0, pz = z0, w = w0, yaw = yaw0, pitch = pitch0;
  const rndF = () => rnd.nextFloat();
  let len = pLen;
  if (len <= 0) {
    const i = 8 * 16 - 16;
    len = i - rnd.nextInt(i / 4);
  }
  let first = false, start = pStart;
  if (start === -1) { start = Math.trunc(len / 2); first = true; }
  let fw = 1.0;
  for (let j = 0; j < 256; ++j) {
    if (j === 0 || rnd.nextInt(3) === 0) fw = f(f(1.0) + f(f(rndF() * rndF()) * f(1.0)));
    widths[j] = f(fw * fw);
  }
  let yf = 0.0, pf1 = 0.0;
  for (; start < len; ++start) {
    let d9 = 1.5 + f(f(mhSin(f(f(f(start) * f(Math.PI)) / f(len))) * w) * f(1.0));
    let d2 = d9 * 3.0;
    d9 = d9 * (rndF() * 0.25 + 0.75);
    d2 = d2 * (rndF() * 0.25 + 0.75);
    const f3 = mhCos(pitch), f4 = mhSin(pitch);
    px += f(mhCos(yaw) * f3);
    py += f4;
    pz += f(mhSin(yaw) * f3);
    pitch = f(pitch * f(0.7));
    pitch = f(pitch + f(pf1 * f(0.05)));
    yaw = f(yaw + f(yf * f(0.05)));
    pf1 = f(pf1 * f(0.8));
    yf = f(yf * f(0.5));
    pf1 = f(pf1 + f(f(f(rndF() - rndF()) * rndF()) * f(2.0)));
    yf = f(yf + f(f(f(rndF() - rndF()) * rndF()) * f(4.0)));
    if (first || rnd.nextInt(4) !== 0) {
      const dx = px - x8, dz = pz - z8, dl = len - start, dr = w + 2.0 + 16.0;
      if (dx * dx + dz * dz - dl * dl > dr * dr) return;
      if (px >= x8 - 16.0 - d9 * 2.0 && pz >= z8 - 16.0 - d9 * 2.0 &&
          px <= x8 + 16.0 + d9 * 2.0 && pz <= z8 + 16.0 + d9 * 2.0) {
        let xA = mhFloor(px - d9) - tx * 16 - 1;
        let xB = mhFloor(px + d9) - tx * 16 + 1;
        let yA = mhFloor(py - d2) - 1;
        let yB = mhFloor(py + d2) + 1;
        let zA = mhFloor(pz - d9) - tz * 16 - 1;
        let zB = mhFloor(pz + d9) - tz * 16 + 1;
        if (xA < 0) xA = 0;
        if (xB > 16) xB = 16;
        if (yA < 1) yA = 1;
        if (yB > 248) yB = 248;
        if (zA < 0) zA = 0;
        if (zB > 16) zB = 16;
        let wet = false;
        for (let j1 = xA; !wet && j1 < xB; ++j1) {
          for (let k1 = zA; !wet && k1 < zB; ++k1) {
            for (let l1 = yB + 1; !wet && l1 >= yA - 1; --l1) {
              if (l1 >= 0 && l1 < 256) {
                const id = get(j1, l1, k1) >> 4;
                if (id === 8 || id === 9) wet = true;
                if (l1 !== yA - 1 && j1 !== xA && j1 !== xB - 1 && k1 !== zA && k1 !== zB - 1) l1 = yA;
              }
            }
          }
        }
        if (!wet) {
          for (let j3 = xA; j3 < xB; ++j3) {
            const d10 = (j3 + tx * 16 + 0.5 - px) / d9;
            for (let i2 = zA; i2 < zB; ++i2) {
              const d7 = (i2 + tz * 16 + 0.5 - pz) / d9;
              if (d10 * d10 + d7 * d7 < 1.0) {
                for (let j2 = yB; j2 > yA; --j2) {
                  const d8 = (j2 - 1 + 0.5 - py) / d2;
                  if ((d10 * d10 + d7 * d7) * widths[j2 - 1] + d8 * d8 / 6.0 < 1.0) {
                    const cur = get(j3, j2, i2);
                    const id = cur >> 4;
                    let grassy = false;
                    if (id === 2) grassy = true;
                    if (RAV_ALWAYS.has(id)) {
                      if (j2 - 1 < 10) set(j3, j2, i2, ST_LAVA_FLOW);
                      else {
                        set(j3, j2, i2, ST_AIR);
                        if (grassy && (get(j3, j2 - 1, i2) >> 4) === 3) {
                          set(j3, j2 - 1, i2, topOfBiome(j3 + tx * 16, i2 + tz * 16));
                        }
                      }
                    }
                  }
                }
              }
            }
          }
          if (first) break;
        }
      }
    }
  }
}

// MapGenBase.generate for one carver kind: neighbor origins + per-origin
// recursiveGenerate. kind 0 = caves, 1 = ravines.
function carveChunk(out, cx, cz, seedBig, biomeColAt, kind, widths) {
  const topOfBiome = (wx, wz) => (topOf(biomeColAt(wx, wz)) >> 4) << 4;
  const base = new JavaRandom(seedBig);
  const j = base.nextLong(), k = base.nextLong();
  const R = 8;
  for (let l = cx - R; l <= cx + R; ++l) {
    for (let i1 = cz - R; i1 <= cz + R; ++i1) {
      const s = seed64((BigInt(l) & M64B) * (j & M64B) ^ ((BigInt(i1) & M64B) * (k & M64B)) ^ (seedBig & M64B));
      const rnd = new JavaRandom(s);
      if (kind === 0) {
        let n = rnd.nextInt(rnd.nextInt(rnd.nextInt(15) + 1) + 1);
        if (rnd.nextInt(7) !== 0) n = 0;
        for (let q = 0; q < n; ++q) {
          const d0 = l * 16 + rnd.nextInt(16);
          const d1 = rnd.nextInt(rnd.nextInt(120) + 8);
          const d2 = i1 * 16 + rnd.nextInt(16);
          let kk = 1;
          if (rnd.nextInt(4) === 0) {
            caveDig(out, new JavaRandom(rnd.nextLong()), cx, cz, d0, d1, d2,
              f(f(1.0) + f(rnd.nextFloat() * f(6.0))), 0.0, 0.0, -1, -1, 0.5, topOfBiome);
            kk += rnd.nextInt(4);
          }
          for (let t = 0; t < kk; ++t) {
            let yaw = f(f(rnd.nextFloat() * f(Math.PI)) * f(2.0));
            let pitch = f(f(f(rnd.nextFloat() - f(0.5)) * f(2.0)) / f(8.0));
            let w = f(f(rnd.nextFloat() * f(2.0)) + rnd.nextFloat());
            if (rnd.nextInt(10) === 0) w = f(w * f(f(f(rnd.nextFloat() * rnd.nextFloat()) * f(3.0)) + f(1.0)));
            caveDig(out, new JavaRandom(rnd.nextLong()), cx, cz, d0, d1, d2, w, yaw, pitch, 0, 0, 1.0, topOfBiome);
          }
        }
      } else if (rnd.nextInt(50) === 0) {
        const d0 = l * 16 + rnd.nextInt(16);
        const d1 = rnd.nextInt(rnd.nextInt(40) + 8) + 20;
        const d2 = i1 * 16 + rnd.nextInt(16);
        const yaw = f(f(rnd.nextFloat() * f(Math.PI)) * f(2.0));
        const pitch = f(f(f(rnd.nextFloat() - f(0.5)) * f(2.0)) / f(8.0));
        const w = f(f(f(rnd.nextFloat() * f(2.0)) + rnd.nextFloat()) * f(2.0));
        ravineDig(out, new JavaRandom(rnd.nextLong()), widths, cx, cz, d0, d1, d2, w, yaw, pitch, 0, 0, topOfBiome);
      }
    }
  }
}
// ---------------------------------------------------------------------------
// G4c ore SHAPE port (WorldGenMinable.generate): ellipsoid-walk veins
// replacing stone-block (id 1, any meta). The counts/heights/stream now live
// in vanilla/decorate.js oresInStream (unified populate stream, U3); the
// mechanics below are shared.
// Vanilla mechanics replicated literally:
//   - populate seeding: setSeed(worldSeed); k,l = odd-ified nextLongs;
//     setSeed(cx*k + cz*l ^ worldSeed) (64-bit long overflow via masking;
//     BigInt division truncates toward zero like Java, so odd-ify matches).
//   - generateOres order: dirt, gravel, diorite, granite, andesite, coal,
//     iron, gold, redstone, diamond, lapis (note diorite BEFORE granite).
//   - genStandardOre1 min/max swap + equal-adjust; lapis genStandardOre2
//     triangular (nextInt(16)+nextInt(16)+0).
//   - No bounds clamp (cross-chunk writes are the caller's domain).
// ---------------------------------------------------------------------------
// (ore tables moved to decorate.js ORE_STREAM)

// WorldGenMinable.generate: (ox,oy,oz) world coords, get/set world-coord fns.
export function minableVein(rand, get, set, ox, oy, oz, oreState, size, direct) {
  const ang = f(rand.nextFloat() * f(Math.PI));
  const sN = f(size);
  const d0 = (ox + 8) + f(f(mhSin(ang) * sN) / f(8.0));
  const d1 = (ox + 8) - f(f(mhSin(ang) * sN) / f(8.0));
  const d2 = (oz + 8) + f(f(mhCos(ang) * sN) / f(8.0));
  const d3 = (oz + 8) - f(f(mhCos(ang) * sN) / f(8.0));
  const d4 = oy + rand.nextInt(3) - 2;
  const d5 = oy + rand.nextInt(3) - 2;
  // PERF (veins): when `direct` is provided ({ov, flatAt, kox, koz}), the
  // candidate test reads the overlay Map + base flat directly — same Map,
  // same keys, same order as get()/set(), minus the per-cell closures.
  // Valid only while computeOrigin's structPhase is false (both call sites —
  // oresInStream, populatePostHook — run after it resets), so no structKeys
  // tracking is needed here.
  if (direct && direct.ov && direct.flatAt) {
    const ov = direct.ov, flatAt = direct.flatAt, kox = direct.kox, koz = direct.koz;
    let mNX = 2147483647, mNZ = 2147483647, mFl = null;
    for (let i = 0; i < size; ++i) {
      const f1 = f(i / sN);
      const d6 = d0 + (d1 - d0) * f1;
      const d7 = d4 + (d5 - d4) * f1;
      const d8 = d2 + (d3 - d2) * f1;
      const d9 = rand.nextDouble() * size / 16.0;
      const sd = mhSin(f(f(Math.PI) * f1));
      const sw = f(sd + f(1.0));
      const d10 = sw * d9 + 1.0;
      const d11 = sw * d9 + 1.0;
      const j = mhFloor(d6 - d10 / 2.0), k = mhFloor(d7 - d11 / 2.0), l = mhFloor(d8 - d10 / 2.0);
      const i1 = mhFloor(d6 + d10 / 2.0), j1 = mhFloor(d7 + d11 / 2.0), k1 = mhFloor(d8 + d10 / 2.0);
      for (let l1 = j; l1 <= i1; ++l1) {
        const d12 = (l1 + 0.5 - d6) / (d10 / 2.0);
        if (d12 * d12 < 1.0) {
          const kx = (l1 - kox + 2048) * 4096;
          for (let i2 = k; i2 <= j1; ++i2) {
            const d13 = (i2 + 0.5 - d7) / (d11 / 2.0);
            if (d12 * d12 + d13 * d13 < 1.0) {
              for (let j2 = l; j2 <= k1; ++j2) {
                const d14 = (j2 + 0.5 - d8) / (d10 / 2.0);
                if (d12 * d12 + d13 * d13 + d14 * d14 < 1.0) {
                  const kk = (kx + (j2 - koz + 2048)) * 2048 + (i2 + 512);
                  let v = ov.get(kk);
                  if (v === undefined) {
                    if (i2 < 0 || i2 > 255) v = -1;
                    else {
                      const nx = l1 >> 4, nz = j2 >> 4;
                      let fl = (nx === mNX && nz === mNZ) ? mFl : null;
                      if (!fl) { fl = flatAt(nx, nz); mNX = nx; mNZ = nz; mFl = fl; }
                      v = fl[(i2 << 8) | ((j2 & 15) << 4) | (l1 & 15)];
                    }
                  }
                  if ((v >> 4) === 1) ov.set(kk, oreState);
                }
              }
            }
          }
        }
      }
    }
    return;
  }
  for (let i = 0; i < size; ++i) {
    const f1 = f(i / sN);
    const d6 = d0 + (d1 - d0) * f1;
    const d7 = d4 + (d5 - d4) * f1;
    const d8 = d2 + (d3 - d2) * f1;
    const d9 = rand.nextDouble() * size / 16.0;
    const sd = mhSin(f(f(Math.PI) * f1));
    const sw = f(sd + f(1.0));
    const d10 = sw * d9 + 1.0;
    const d11 = sw * d9 + 1.0;
    const j = mhFloor(d6 - d10 / 2.0), k = mhFloor(d7 - d11 / 2.0), l = mhFloor(d8 - d10 / 2.0);
    const i1 = mhFloor(d6 + d10 / 2.0), j1 = mhFloor(d7 + d11 / 2.0), k1 = mhFloor(d8 + d10 / 2.0);
    for (let l1 = j; l1 <= i1; ++l1) {
      const d12 = (l1 + 0.5 - d6) / (d10 / 2.0);
      if (d12 * d12 < 1.0) {
        for (let i2 = k; i2 <= j1; ++i2) {
          const d13 = (i2 + 0.5 - d7) / (d11 / 2.0);
          if (d12 * d12 + d13 * d13 < 1.0) {
            for (let j2 = l; j2 <= k1; ++j2) {
              const d14 = (j2 + 0.5 - d8) / (d10 / 2.0);
              if (d12 * d12 + d13 * d13 + d14 * d14 < 1.0) {
                if ((get(l1, i2, j2) >> 4) === 1) set(l1, i2, j2, oreState);
              }
            }
          }
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// createTerrain(seed) — builds the 7 noise streams in vanilla order, then
// exposes genBaseChunk(cx, cz, biomeQuarterAt, biomeColAt).
// biomeQuarterAt(bx, bz): scale-1:4 biome id (GenLayer entry_4 query) —
// heights only (vanilla setBlocksInChunk's 10x10 field).
// biomeColAt(wx, wz): scale-1:1 biome id at world block coords (vanilla
// biomesForGeneration) — surface tops + carver re-topping. The old single
// closure fed the 1:4 array to the surface too (misindexed by the block-vs-
// quarter scale gap), mottling tops at every biome border.
// ---------------------------------------------------------------------------
// worldType mirrors ChunkProviderGenerate.field_177475_o: 'amplified'
// applies the AMPLIFIED f5/f6 branch in genDensities (vanilla
// ChunkProviderGenerate.func_147423_a lines 255-258). All other types
// (default/largeBiomes/customized) leave the branch inactive.
// settings carries the full ChunkProviderSettings (custom.js for
// customized; defaultSettings() otherwise): seaLevel truncates like the
// int field, useLavaOceans swaps the sea fill (field_177476_s),
// useCaves/useRavines gate the provideChunk carvers (all default true).
export function createTerrain(seed, settings, worldType) {
  const S = settings || defaultSettings();
  const amplified = worldType === 'amplified';
  const seaLevel = (typeof S.seaLevel === 'number' && isFinite(S.seaLevel)) ? Math.trunc(S.seaLevel) : 63;
  // Vanilla ChunkProviderGenerate builds its own Random(seed): take the raw
  // world seed here (G5 wiring passes the world seed, not a stream).
  const seedBig = typeof seed === 'bigint' ? seed : BigInt(Math.trunc(Number(seed)));
  const rand = new JavaRandom(seedBig);
  // Vanilla init order (ChunkProviderGenerate.<init> lines 83-90):
  const minNoise = new NoiseGeneratorOctaves(rand, 16);   // field_147431_j
  const maxNoise = new NoiseGeneratorOctaves(rand, 16);   // field_147432_k
  const mainNoise = new NoiseGeneratorOctaves(rand, 8);   // field_147429_l
  const stonePerlin = new NoiseGeneratorPerlin(rand, 4);  // field_147430_m
  const scaleNoise = new NoiseGeneratorOctaves(rand, 10); // noiseGen5 (unused in G3)
  const depthNoise = new NoiseGeneratorOctaves(rand, 16); // noiseGen6
  void scaleNoise;
  const mobNoise = new NoiseGeneratorOctaves(rand, 8);    // slimes only; unused
  void mobNoise;
  let stoneScratch = null;  // reused like vanilla's stoneNoise field
  let mesaState = null;     // bands + E/F/G perlins, built once from seed
  const getMesa = () => (mesaState || (mesaState = buildMesa(seedBig)));
  const ravWidths = new Float64Array(1024); // MapGenRavine.field_75046_d

  const parabolic = new Float32Array(25);
  for (let i = -2; i <= 2; ++i)
    for (let jj = -2; jj <= 2; ++jj) {
      // Vanilla: 10.0F / MathHelper.sqrt_float((float)(i*i+j*j) + 0.2F).
      // sqrt_float widens the float sum to double, sqrt, narrows once — so
      // the float sum must be built with float ops (0.2F, not double 0.2).
      const s = f(i * i + jj * jj);
      const t = f(s + f(0.2));
      parabolic[i + 2 + (jj + 2) * 5] = f(f(10.0) / f(Math.sqrt(t)));
    }

  // Scratch (reused like vanilla's fields).
  const g = { depth: null, d: null, e: null, ff: null, dens: null };

  function genDensities(cx4, cz4, biomeAt) {
    // 10x10 biome column at (cx4-2, cz4-2).
    const bio = new Int32Array(100);
    for (let ix = 0; ix < 10; ++ix)
      for (let iz = 0; iz < 10; ++iz)
        bio[ix + iz * 10] = biomeAt(cx4 - 2 + ix, cz4 - 2 + iz);

    g.depth = depthNoise.generateNoiseOctaves2D(g.depth, cx4, cz4, 5, 5,
      S.depthNoiseScaleX, S.depthNoiseScaleZ);
    const coord = S.coordinateScale, height = S.heightScale;
    g.d = mainNoise.generateNoiseOctaves(g.d, cx4, 0, cz4, 5, 33, 5,
      f(coord / S.mainNoiseScaleX), f(height / S.mainNoiseScaleY), f(coord / S.mainNoiseScaleZ));
    g.e = minNoise.generateNoiseOctaves(g.e, cx4, 0, cz4, 5, 33, 5,
      coord, height, coord);
    g.ff = maxNoise.generateNoiseOctaves(g.ff, cx4, 0, cz4, 5, 33, 5,
      coord, height, coord);
    if (g.dens == null || g.dens.length < 825) g.dens = new Float64Array(825);
    const dens = g.dens;
    let i = 0, jj = 0;
    for (let k = 0; k < 5; ++k) {
      for (let l = 0; l < 5; ++l) {
        let f2 = f(0.0), f3 = f(0.0), f4 = f(0.0);
        const center = biomeHeight(bio[k + 2 + (l + 2) * 10]);
        for (let j1 = -2; j1 <= 2; ++j1) {
          for (let k1 = -2; k1 <= 2; ++k1) {
            const hgt = biomeHeight(bio[k + j1 + 2 + (l + k1 + 2) * 10]);
            let f5 = f(S.biomeDepthOffset + f(hgt[0] * S.biomeDepthWeight));
            let f6 = f(S.biomeScaleOffset + f(hgt[1] * S.biomeScaleWeight));
            if (amplified && f5 > f(0.0)) {
              f5 = f(f(1.0) + f(f5 * f(2.0)));
              f6 = f(f(1.0) + f(f6 * f(4.0)));
            }
            let f7 = f(parabolic[j1 + 2 + (k1 + 2) * 5] / f(f5 + 2.0));
            if (hgt[0] > center[0]) f7 = f(f7 / 2.0);
            f2 = f(f2 + f(f6 * f7));
            f3 = f(f3 + f(f5 * f7));
            f4 = f(f4 + f7);
          }
        }
        f2 = f(f2 / f4);
        f3 = f(f3 / f4);
        f2 = f(f(f2 * f(0.9)) + f(0.1));
        f3 = f(f(f(f3 * f(4.0)) - f(1.0)) / f(8.0));
        let d7 = g.depth[jj] / 8000.0;
        if (d7 < 0.0) d7 = -d7 * 0.3;
        d7 = d7 * 3.0 - 2.0;
        if (d7 < 0.0) {
          d7 = d7 / 2.0;
          if (d7 < -1.0) d7 = -1.0;
          d7 = d7 / 1.4;
          d7 = d7 / 2.0;
        } else {
          if (d7 > 1.0) d7 = 1.0;
          d7 = d7 / 8.0;
        }
        ++jj;
        const d8 = f3, d9 = f2;
        let dd = d8 + d7 * 0.2;
        dd = dd * S.baseSize / 8.0;
        const d0 = S.baseSize + dd * 4.0;
        for (let l1 = 0; l1 < 33; ++l1) {
          let d1 = (((l1 - d0) * S.stretchY) * 128.0 / 256.0) / d9;
          if (d1 < 0.0) d1 *= 4.0;
          const d2 = g.e[i] / S.lowerLimitScale;
          const d3 = g.ff[i] / S.upperLimitScale;
          const d4 = (g.d[i] / 10.0 + 1.0) / 2.0;
          let d5 = denormalizeClamp(d2, d3, d4) - d1;
          if (l1 > 29) {
            const d6 = f((l1 - 29) / f(3.0));
            d5 = d5 * (1.0 - d6) + -10.0 * d6;
          }
          dens[i] = d5;
          ++i;
        }
      }
    }
    return dens;
  }

  // Block index: (y << 8) | (z << 4) | x.
  function genBaseChunk(cx, cz, biomeQuarterAt, biomeColAt) {
    const dens = genDensities(cx * 4, cz * 4, biomeQuarterAt);
    const out = new Uint16Array(16 * 256 * 16);
    const sea = seaLevel;
    // field_177476_s: lava oceans when useLavaOceans (default water).
    const oceanState = S.useLavaOceans ? ST_LAVA : ST_WATER;
    for (let ci = 0; ci < 4; ++ci) {
      const j = ci * 5, kk = (ci + 1) * 5;
      for (let cl = 0; cl < 4; ++cl) {
        const i1 = (j + cl) * 33, j1 = (j + cl + 1) * 33;
        const k1 = (kk + cl) * 33, l1 = (kk + cl + 1) * 33;
        for (let i2 = 0; i2 < 32; ++i2) {
          const d0 = 0.125;
          let d1 = dens[i1 + i2], d2 = dens[j1 + i2];
          let d3 = dens[k1 + i2], d4 = dens[l1 + i2];
          const d5 = (dens[i1 + i2 + 1] - d1) * d0;
          const d6 = (dens[j1 + i2 + 1] - d2) * d0;
          const d7 = (dens[k1 + i2 + 1] - d3) * d0;
          const d8 = (dens[l1 + i2 + 1] - d4) * d0;
          for (let j2 = 0; j2 < 8; ++j2) {
            const d9 = 0.25;
            let d10 = d1, d11 = d2;
            const d12 = (d3 - d1) * d9, d13 = (d4 - d2) * d9;
            for (let k2 = 0; k2 < 4; ++k2) {
              const d14 = 0.25;
              const d16 = (d11 - d10) * d14;
              let lv = d10 - d16;
              for (let l2 = 0; l2 < 4; ++l2) {
                if ((lv += d16) > 0.0) {
                  out[((i2 * 8 + j2) << 8) | ((cl * 4 + l2) << 4) | (ci * 4 + k2)] = ST_STONE;
                } else if (i2 * 8 + j2 < sea) {
                  out[((i2 * 8 + j2) << 8) | ((cl * 4 + l2) << 4) | (ci * 4 + k2)] = oceanState;
                }
              }
              d10 += d12; d11 += d13;
            }
            d1 += d5; d2 += d6; d3 += d7; d4 += d8;
          }
        }
      }
    }
    // Surface (G4a): replaceBlocksForBiome — stoneNoise region, then the
    // per-biome top-down column loop (bedrock draws inline, vanilla
    // i-outer/j-inner order). (long)cx * 341873128712L + (long)cz *
    // 132897987541L with long overflow.
    stoneScratch = stonePerlin.region(stoneScratch, cx * 16, cz * 16, 16, 16, 0.0625, 0.0625);
    const cseed = seed64(BigInt(cx) * 341873128712n + BigInt(cz) * 132897987541n);
    const crand = new JavaRandom(cseed);
    // Stash the post-surface height bound on the flat array for freezeFast.
    // Carvers below only remove blocks, so this is never too low.
    out.topY = replaceSurface(out, cx, cz, biomeColAt, stoneScratch, crand, getMesa(), seaLevel);
    // G4b carvers in provideChunk order (caves then ravines), each gated
    // by its use flag (both default true; undefined counts as true).
    if (S.useCaves !== false) carveChunk(out, cx, cz, seedBig, biomeColAt, 0, ravWidths);
    if (S.useRavines !== false) carveChunk(out, cx, cz, seedBig, biomeColAt, 1, ravWidths);
    return out;
  }

  return { settings: S, genBaseChunk, genDensities, biomeHeight, parabolic };
}
