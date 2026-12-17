// vanilla26/end-ref263.js — pure-JS 26.3 End reference generator.
//
// This mirrors the native Rust `end26_*` stage (rustcore/src/end.rs) and the
// vanilla 26.3 End density graph, without WASM:
//
//   end/outer_islands: 26.3 EndIslandFunction (see end-simplex263.js)
//   end/islands = max(main island slab, end_outer_islands)
//   end/sloped_cheese = add(end/islands, end/base_3d_noise)
//   final_density = add(squeeze(interpolated(8, 4,
//       mul(blend_density(lerp(grad_y 4..32 0..1, -0.234375,
//          lerp(grad_y 56..312 1..0, -23.4375, sloped_cheese))), 0.64))),
//       beardifier 0)
//   material_rule/end = end_stone (unconditional)
//
// `end/base_3d_noise` is evaluated through density263.js so its old blended
// noise matches the jar/d263 interpreter bit for bit. Every float op uses
// Math.fround in Java/Rust source order.
//
// The biome grid is the real 26.3 TheEndBiomeSource:
//   quart -> block (q * 4) -> chunk (block >> 4)
//   chunkX^2 + chunkZ^2 <= 4096 -> the_end (58)
//   else erosion = end/islands at ((chunkX*2+1)*8, blockY, (chunkZ*2+1)*8):
//     > 0.25 -> end_highlands (18)
//     >= -0.0625 -> end_midlands (19)
//     < -0.21875 -> small_end_islands (45)
//     else end_barrens (17)
// The erosion sample does not depend on y (end/islands ignores y), so each
// quart column repeats its biome through all y sections.
//
// Height: the 26.3 End dimension uses height 256, min_y 0 (End cities reach
// y 177), so the reference fills y 0..255 (16 sections) and a 64-cell quart
// y biome grid. The native stage uses the same full-height layout.
import { loadDensityContext263 } from './density263.js';
import { EndIslandNoise263 } from './end-simplex263.js';
import { defaultState263 } from '../../modules/shared.js';

const f = Math.fround;
const fadd = (a, b) => f(a + b);
const fsub = (a, b) => f(a - b);
const fmul = (a, b) => f(a * b);
const flerp = (a, b, t) => fadd(a, fmul(t, fsub(b, a)));

export const END_HEIGHT = 256;
export const END_MIN_Y = 0;
const GRID_X = 3; // cell_xz = 8 -> base, base+8, base+16
const GRID_Y = END_HEIGHT / 4 + 1; // cell_y = 4 -> 0, 4, ..., 256 (65)
const GRID_Z = 3;

export const END_BIOME_THE_END = 58;
export const END_BIOME_HIGHLANDS = 18;
export const END_BIOME_MIDLANDS = 19;
export const END_BIOME_SMALL_ISLANDS = 45;
export const END_BIOME_BARRENS = 17;

const asMap = (v) => {
  if (v instanceof Map) return new Map(v);
  return new Map(Object.entries(v || {}));
};

const floorDiv = (a, b) => Math.floor(a / b);

// end/islands main-island branch (slice y=0):
//   clamp(100 - sqrt(x^2 + z^2), -100, 80); (v - 8) * 0.0078125
export function mainIslandsValue(x, z) {
  const dx = f(-(x | 0));
  const dz = f(-(z | 0));
  const dist = f(Math.sqrt(dx * dx + dz * dz));
  const v = f(f(100.0) - dist);
  const clamped = v < f(-100.0) ? f(-100.0) : (v > f(80.0) ? f(80.0) : v);
  return fmul(fsub(clamped, f(8.0)), f(0.0078125));
}

// Gradient263 sample for the y axis with clamp_to_edge tiling (float order).
function gradY(y, from, to, fromV, toV) {
  const factor = f(f(toV - fromV) / f(to - from));
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const c = Math.max(lo, Math.min(y, hi));
  return fadd(f(fromV), fmul(f(c - from), factor));
}

// Unary squeeze: c = clamp(a, -1, 1); c/2 - (c*c*c)/24, float-rounded.
function squeeze(a) {
  const c = Math.max(-1.0, Math.min(1.0, a));
  const c2 = fmul(c, c);
  const c3 = fmul(c2, c);
  return fsub(f(c / 2.0), f(c3 / 24.0));
}

/**
 * Build the pure-JS 26.3 End reference.
 *
 * opts:
 *   seed        world seed (number/string/BigInt)
 *   density     density function map (needs minecraft:end/base_3d_noise)
 *   noise       noise parameter map (for old_blended_noise)
 *   ctx         optional prebuilt DensityContext263 (instead of seed/density/noise)
 *   endStone    optional end_stone state id (defaults to defaultState263)
 *   air         optional air state id
 *   biomeIds    optional {the_end, end_highlands, end_midlands,
 *                        small_end_islands, end_barrens}
 */
export function buildEndRef263(opts = {}) {
  const seed = opts.seed;
  const ctx = opts.ctx || loadDensityContext263({
    seed,
    density: asMap(opts.density),
    noise: asMap(opts.noise),
  });
  const baseNoise = ctx.sampler('minecraft:end/base_3d_noise');
  const outerNoise = new EndIslandNoise263(seed !== undefined ? seed : ctx.seed);
  const endStone = opts.endStone !== undefined ? opts.endStone : defaultState263('end_stone');
  const air = opts.air !== undefined ? opts.air : defaultState263('air');
  const ids = {
    the_end: opts.biomeIds?.the_end ?? END_BIOME_THE_END,
    end_highlands: opts.biomeIds?.end_highlands ?? END_BIOME_HIGHLANDS,
    end_midlands: opts.biomeIds?.end_midlands ?? END_BIOME_MIDLANDS,
    small_end_islands: opts.biomeIds?.small_end_islands ?? END_BIOME_SMALL_ISLANDS,
    end_barrens: opts.biomeIds?.end_barrens ?? END_BIOME_BARRENS,
  };
  const height = END_HEIGHT;
  const grid = new Float32Array(GRID_X * GRID_Y * GRID_Z);

  function outerDensity(x, z) {
    return outerNoise.density(x, z);
  }

  function endIslands(x, y, z) {
    // `end/islands` = max(main slab, end_outer_islands); both ignore y.
    return Math.max(mainIslandsValue(x, z), outerDensity(x, z));
  }

  function slopedCheeseAt(x, y, z, islands) {
    const base = baseNoise.sample(ctx, x, y, z);
    return fadd(islands, base);
  }

  function endInner(x, y, z, islands) {
    const sloped = slopedCheeseAt(x, y, z, islands);
    const a2 = gradY(y, 56, 312, f(1.0), f(0.0));
    let v2;
    if (a2 === 0) v2 = f(-23.4375);
    else if (a2 === 1) v2 = sloped;
    else v2 = flerp(f(-23.4375), sloped, a2);
    const a1 = gradY(y, 4, 32, f(0.0), f(1.0));
    let v1;
    if (a1 === 0) v1 = f(-0.234375);
    else if (a1 === 1) v1 = v2;
    else v1 = flerp(f(-0.234375), v2, a1);
    return fmul(v1, f(0.64));
  }

  // Real 26.3 TheEndBiomeSource.
  function biomeAtQuart(qx, qy, qz) {
    const blockX = qx * 4;
    const blockY = qy * 4;
    const blockZ = qz * 4;
    const chunkX = floorDiv(blockX, 16);
    const chunkZ = floorDiv(blockZ, 16);
    if (chunkX * chunkX + chunkZ * chunkZ <= 4096) return ids.the_end;
    const sampleX = (chunkX * 2 + 1) * 8;
    const sampleZ = (chunkZ * 2 + 1) * 8;
    const erosion = endIslands(sampleX, blockY, sampleZ);
    if (erosion > 0.25) return ids.end_highlands;
    if (erosion >= -0.0625) return ids.end_midlands;
    return erosion < -0.21875 ? ids.small_end_islands : ids.end_barrens;
  }

  /**
   * Generate one End chunk: blocks u16[16*256*16] (lx + lz*16 + iy*256),
   * biomes u8[64*16] (((iyCell*4+qz)*4)+qx).
   */
  function generateChunk(cx, cz) {
    const baseX = cx * 16;
    const baseZ = cz * 16;

    // Corner grid: x/z outer-islands and main-island terms only depend on
    // (x,z), so sample them once per corner column.
    for (let ix = 0; ix < GRID_X; ix++) {
      const x = baseX + ix * 8;
      for (let iz = 0; iz < GRID_Z; iz++) {
        const z = baseZ + iz * 8;
        const islands = Math.max(mainIslandsValue(x, z), outerDensity(x, z));
        for (let iy = 0; iy < GRID_Y; iy++) {
          const y = iy * 4;
          grid[(iy * GRID_Z + iz) * GRID_X + ix] = endInner(x, y, z, islands);
        }
      }
    }

    const blocks = new Uint16Array(16 * height * 16);
    for (let lz = 0; lz < 16; lz++) {
      const iz0 = lz >> 3;
      const fz = f((lz & 7) * 0.125);
      for (let lx = 0; lx < 16; lx++) {
        const ix0 = lx >> 3;
        const fx = f((lx & 7) * 0.125);
        const colBase = lx + lz * 16;
        for (let iy = 0; iy < height; iy++) {
          const my = iy & 3;
          const gy0 = iy >> 2;
          const fy = f(my * 0.25);
          let d;
          if ((lx & 7) === 0 && my === 0 && (lz & 7) === 0) {
            d = grid[(gy0 * GRID_Z + iz0) * GRID_X + ix0];
          } else {
            const at = (ax, ay, az) => grid[(ay * GRID_Z + az) * GRID_X + ax];
            const c000 = at(ix0, gy0, iz0);
            const c100 = at(ix0 + 1, gy0, iz0);
            const c010 = at(ix0, gy0 + 1, iz0);
            const c110 = at(ix0 + 1, gy0 + 1, iz0);
            const c001 = at(ix0, gy0, iz0 + 1);
            const c101 = at(ix0 + 1, gy0, iz0 + 1);
            const c011 = at(ix0, gy0 + 1, iz0 + 1);
            const c111 = at(ix0 + 1, gy0 + 1, iz0 + 1);
            const x00 = flerp(c000, c100, fx);
            const x10 = flerp(c010, c110, fx);
            const x01 = flerp(c001, c101, fx);
            const x11 = flerp(c011, c111, fx);
            d = flerp(flerp(x00, x10, fy), flerp(x01, x11, fy), fz);
          }
          blocks[colBase + iy * 256] = squeeze(d) > 0 ? endStone : air;
        }
      }
    }

    // Biomes: 4x4 quart columns x 64 quart y cells. The vanilla End biome
    // source samples erosion at the chunk center ((chunkX*2+1)*8), so every
    // quart cell in this chunk shares one biome (and erosion ignores y).
    const biomes = new Uint8Array((height >> 4) * 64);
    biomes.fill(biomeAtQuart(cx * 4, 0, cz * 4));
    return { blocks, biomes };
  }

  return {
    seed,
    ctx,
    height,
    minY: END_MIN_Y,
    outerNoise,
    mainIslands: mainIslandsValue,
    outerIslands: outerDensity,
    endIslands,
    endInner,
    biomeAtQuart,
    generateChunk,
    ids,
  };
}

/** One-chunk convenience for callers that only need a reference chunk. */
export function generateEndRefChunk(opts, cx, cz) {
  return buildEndRef263(opts).generateChunk(cx, cz);
}
