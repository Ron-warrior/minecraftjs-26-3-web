// end.rs — 26.3 End terrain stage in Rust (end26_*), vanilla-exact.
//
// Deterministic implementation of the 26.3 End dimension from the datapack
// fixtures in tests/fixtures/263-data:
//
//   noise_settings/end.json:
//     noise {height:128, min_y:0} in the fixture; the the_end dimension_type is
//     height 256, min_y 0, logical_height 256. This stage fills the full
//     dimension height y = 0..255 (sections 4..19 of the engine layout); air
//     above the terrain, so structures (End cities up to y 177) fit in native
//     output. sea_level 0, default_block end_stone, default_fluid air,
//     material_rule minecraft:end (unconditional end_stone), no aquifers, no
//     carvers (all five End biomes list carvers: []).
//   final_density =
//     add(squeeze(interpolated(cell_xz=8, cell_y=4,
//        mul(blend_density(lerp(grad_y(4..32, 0..1), -0.234375,
//          lerp(grad_y(56..312, 1..0), -23.4375,
//            end/sloped_cheese))), 0.64))), beardifier=0)
//   sloped_cheese = add(max(end/islands), end/base_3d_noise)
//   end/base_3d_noise = old_blended_noise(xz_scale 0.25, y_scale 0.25,
//                       xz_factor 80, y_factor 160, smear_scale_multiplier 4)
//   end/islands = cache(max(
//     slice(y=0, mul(sub(clamp(100 - euclidean_distance_to_origin, -100, 80),
//                        8), 0.0078125)),
//     end_outer_islands))
//   material_rule/end.json = block end_stone (unconditional).
//
// 26.3 `end_outer_islands` is EndIslandFunction (exact, via crate::end_noise):
//   LegacyRandomSource(worldSeed).consumeCount(17292) -> SimplexNoise.
//   getHeightValue(noise, sectionX, sectionZ):
//     chunkX = sectionX / 2, chunkZ = sectionZ / 2,
//     subX = sectionX % 2, subZ = sectionZ % 2 (Java truncating int ops),
//     doffs = -100.0F (26.3: no main island inside this function);
//     for xo, zo in -12..=12:
//       tx = chunkX + xo, tz = chunkZ + zo
//       if tx*tx + tz*tz > 4096 && noise.getValue(tx, tz) < -0.9F:
//         islandSize = ((|tx| * 3439) + (|tz| * 147)) % 13 + 9
//         xd = subX - xo*2, zd = subZ - zo*2
//         newDoffs = clamp(100 - sqrt(xd*xd + zd*zd) * islandSize, -100, 80)
//         doffs = max(doffs, newDoffs)
//     density at block (x, z) = (height(x/8, z/8) - 8) / 128.
//
// End biomes follow TheEndBiomeSource exactly:
//   For quart cell (wx, wz): chunkX = floorDiv(wx, 16), chunkZ = floorDiv(wz, 16).
//   chunkX^2 + chunkZ^2 <= 4096 -> the_end (58).
//   Else sampleX = (chunkX*2 + 1)*8, sampleZ = (chunkZ*2 + 1)*8 and evaluate
//   the erosion density function `end/islands` at (sampleX, blockY, sampleZ):
//     > 0.25F       -> end_highlands (18)
//     >= -0.0625F   -> end_midlands (19)
//     < -0.21875F   -> small_end_islands (45)
//     otherwise     -> end_barrens (17)
//   (end/islands is max(main slab, outer islands); both branches ignore y, so
//   the End biome grid is identical in every y quart cell.)
//
// Blending (`blend_density`) is the identity for a new world (blend_alpha = 1,
// blend_offset = 0), as in density263.js. `beardifier` is 0 (no structure
// pieces feed it). Float rounding is preserved through the density tree; the
// base 3D noise is sampled from the d263 op interpreter (old_blended_noise,
// bit-identical to noise263/density263).
//
// ABI (no allocator; caller-supplied linear memory):
//   end26_version() -> 2
//   end26_setup(seed_lo, seed_hi, base_noise_root, end_stone, air) -> i32
//       base_noise_root is a d263 op index for `minecraft:end/base_3d_noise`
//       (harness installs d263 tables with d263Setup). If < 0 a deterministic
//       internal value-noise fallback is used.
//   end26_chunk(cx, cz, out_blocks, out_biomes) -> i32
//       out_blocks: u16[16 * 256 * 16], index lx + lz*16 + iy*256 (y 0..255)
//       out_biomes: u8[64 * 16], index ((iyCell * 4 + qz) * 4 + qx) for y 0..255
#![allow(static_mut_refs)]

use crate::d263;
use crate::end_noise::{end_outer_density, LegacyRandom, SimplexNoise};

const HEIGHT: i32 = 256;
const GRID_X: usize = 3; // cell_xz = 8 -> x = base, base+8, base+16
const GRID_Y: usize = 65; // cell_y = 4 -> y = 0, 4, ..., 256
const GRID_Z: usize = 3;
const GRID_N: usize = GRID_X * GRID_Y * GRID_Z;

// Official 26.3 biome registry ids (app/data/mc263-biomes.json).
const BIOME_THE_END: i32 = 58;
const BIOME_END_HIGHLANDS: i32 = 18;
const BIOME_END_MIDLANDS: i32 = 19;
const BIOME_SMALL_END_ISLANDS: i32 = 45;
const BIOME_END_BARRENS: i32 = 17;

static mut SEED: u64 = 0;
static mut BASE_ROOT: i32 = -1;
static mut END_STONE: u16 = 1;
static mut AIR: u16 = 0;
static mut READY: bool = false;
static mut ISLAND_NOISE: Option<SimplexNoise> = None;
static mut GRID: [f32; GRID_N] = [0.0; GRID_N];

#[inline(always)]
fn as_ptr(p: i32) -> usize {
    (p as u32) as usize
}
#[inline(always)]
fn fldiv(a: i32, b: i32) -> i32 {
    if a >= 0 {
        a / b
    } else {
        -((-a + b - 1) / b)
    }
}
#[inline(always)]
fn flerp32(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

// ---------------------------------------------------------------------------
// deterministic hash / value noise (used only by the base-noise fallback when
// no d263 root is supplied)
// ---------------------------------------------------------------------------

#[inline(always)]
fn mix64(mut h: u64) -> u64 {
    h ^= h >> 30;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 27;
    h = h.wrapping_mul(0x94D0_49BB_1331_11EB);
    h ^= h >> 31;
    h
}

#[inline(always)]
fn hash3(x: i32, y: i32, z: i32, seed: u64) -> f64 {
    let h = seed
        ^ (x as i64 as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (y as i64 as u64).wrapping_mul(0xD6E8_FEB8_6659_FD93)
        ^ (z as i64 as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
    ((mix64(h) >> 11) as f64) * (1.0 / 9007199254740992.0)
}

#[inline(always)]
fn smooth(t: f64) -> f64 {
    t * t * (3.0 - 2.0 * t)
}

#[inline(always)]
fn flerp_t(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

/// Smooth 3D value noise in [0, 1), used only if no d263 base-noise root is
/// passed to end26_setup.
fn value3(x: f64, y: f64, z: f64, seed: u64) -> f64 {
    let xi = x.floor() as i32;
    let yi = y.floor() as i32;
    let zi = z.floor() as i32;
    let tx = smooth(x - xi as f64);
    let ty = smooth(y - yi as f64);
    let tz = smooth(z - zi as f64);
    let c000 = hash3(xi, yi, zi, seed);
    let c100 = hash3(xi + 1, yi, zi, seed);
    let c010 = hash3(xi, yi + 1, zi, seed);
    let c110 = hash3(xi + 1, yi + 1, zi, seed);
    let c001 = hash3(xi, yi, zi + 1, seed);
    let c101 = hash3(xi + 1, yi, zi + 1, seed);
    let c011 = hash3(xi, yi + 1, zi + 1, seed);
    let c111 = hash3(xi + 1, yi + 1, zi + 1, seed);
    let x00 = flerp_t(c000, c100, tx);
    let x10 = flerp_t(c010, c110, tx);
    let x01 = flerp_t(c001, c101, tx);
    let x11 = flerp_t(c011, c111, tx);
    flerp_t(flerp_t(x00, x10, ty), flerp_t(x01, x11, ty), tz)
}

/// Base 3D noise (fixture `minecraft:end/base_3d_noise`, old_blended_noise).
/// The d263 op interpreter already implements its exact permutation/noise
/// graph (seeded noise263 + F263), so evaluate that root when provided.
#[inline(always)]
unsafe fn base_noise(x: i32, y: i32, z: i32) -> f32 {
    if BASE_ROOT >= 0 {
        d263::bump_epoch();
        return d263::eval_op(BASE_ROOT, x as f64, y as f64, z as f64);
    }
    // Fallback: deterministic value-noise field with a similar amplitude.
    let s = SEED ^ 0x3c6e_f372_fe94_f82b;
    let v = value3(x as f64 * 0.04, y as f64 * 0.06, z as f64 * 0.04, s) * 2.0 - 1.0;
    let v2 = value3(x as f64 * 0.12, y as f64 * 0.16, z as f64 * 0.12, s ^ 0xa5a5) * 2.0 - 1.0;
    (v * 0.75 + v2 * 0.25) as f32
}

// ---------------------------------------------------------------------------
// end/islands: main island slab + vanilla 26.3 outer islands
// ---------------------------------------------------------------------------

/// Main-island branch of end/islands, float-rounded like density263.js:
/// clamp(100 - sqrt(x^2+z^2), -100, 80); (v - 8) * 0.0078125.
/// The fixture wraps this in slice(axis=y, coordinate=0), so y is not used.
#[inline(always)]
fn main_islands(x: i32, z: i32) -> f32 {
    let dx = (-(x as f32)) as f64; // DistanceToPoint263: f(0 - x)
    let dz = (-(z as f32)) as f64;
    let dist = (dx * dx + dz * dz).sqrt() as f32;
    let clamped = (100.0f32 - dist).max(-100.0).min(80.0);
    (clamped - 8.0f32) * 0.0078125f32
}

#[inline(always)]
unsafe fn island_noise() -> &'static SimplexNoise {
    match ISLAND_NOISE.as_ref() {
        Some(n) => n,
        None => core::hint::unreachable_unchecked(),
    }
}

/// Exact 26.3 `minecraft:end_outer_islands` density at block (x, z).
/// Both this and the main slab ignore y (slice y=0 / 2D SimplexNoise).
#[inline(always)]
unsafe fn outer_density(x: i32, z: i32) -> f32 {
    end_outer_density(island_noise(), x, z)
}

/// end/islands = max(main slab, outer islands) at block (x, z).
#[inline(always)]
unsafe fn islands_at(x: i32, z: i32) -> f32 {
    let main = main_islands(x, z);
    let outer = outer_density(x, z);
    main.max(outer)
}

#[inline(always)]
unsafe fn sloped_cheese(x: i32, y: i32, z: i32, islands: f32) -> f32 {
    let base = base_noise(x, y, z);
    islands + base // fadd
}

/// Gradient263 sample for the y axis with clamp_to_edge tiling.
#[inline(always)]
fn grad_y(y: i32, from: i32, to: i32, from_v: f32, to_v: f32) -> f32 {
    let factor = (to_v - from_v) / ((to - from) as f32);
    let lo = from.min(to);
    let hi = from.max(to);
    let c = y.max(lo).min(hi);
    from_v + ((c - from) as f32) * factor
}

/// f(x, y, z) inside `interpolated`: mul(lerp(...), 0.64). All arithmetic is
/// in f32 like density263's F263 helpers, evaluating in source order.
#[inline(always)]
unsafe fn end_inner(x: i32, y: i32, z: i32, islands: f32) -> f32 {
    let sloped = sloped_cheese(x, y, z, islands);
    let a2 = grad_y(y, 56, 312, 1.0, 0.0);
    let v2 = if a2 == 0.0 {
        -23.4375f32
    } else if a2 == 1.0 {
        sloped
    } else {
        flerp32(-23.4375f32, sloped, a2)
    };
    let a1 = grad_y(y, 4, 32, 0.0, 1.0);
    let v1 = if a1 == 0.0 {
        -0.234375f32
    } else if a1 == 1.0 {
        v2
    } else {
        flerp32(-0.234375f32, v2, a1)
    };
    v1 * 0.64f32
}

/// Unary squeeze: c = clamp(a, -1, 1); c/2 - (c*c*c)/24, rounded like JS.
#[inline(always)]
fn squeeze(a: f32) -> f32 {
    let c = a.max(-1.0).min(1.0);
    let c2 = c * c;
    let c3 = c2 * c;
    let cubic = ((c3 as f64) / 24.0) as f32;
    (c / 2.0f32) - cubic
}

// ---------------------------------------------------------------------------
// biomes (TheEndBiomeSource)
// ---------------------------------------------------------------------------

/// Biome id for a quart cell in block coords (wx, wz). Exact 26.3
/// TheEndBiomeSource: the_end within 4096 chunk^2, otherwise erosion
/// (`end/islands`) sampled at ((chunkX*2+1)*8, blockY, (chunkZ*2+1)*8).
/// Both erosion branches ignore y, so this does not depend on quart y.
#[inline(always)]
unsafe fn end_biome_at(wx: i32, wz: i32) -> i32 {
    let chunk_x = fldiv(wx, 16);
    let chunk_z = fldiv(wz, 16);
    let cx = chunk_x as i64;
    let cz = chunk_z as i64;
    if cx * cx + cz * cz <= 4096 {
        return BIOME_THE_END;
    }
    let sample_x = (chunk_x * 2 + 1) * 8;
    let sample_z = (chunk_z * 2 + 1) * 8;
    let erosion = islands_at(sample_x, sample_z);
    if erosion > 0.25f32 {
        BIOME_END_HIGHLANDS
    } else if erosion >= -0.0625f32 {
        BIOME_END_MIDLANDS
    } else if erosion < -0.21875f32 {
        BIOME_SMALL_END_ISLANDS
    } else {
        BIOME_END_BARRENS
    }
}

// ---------------------------------------------------------------------------
// exports
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn end26_version() -> i32 {
    2
}

/// Install seed, base-noise root op index and state ids. Builds the exact
/// vanilla island SimplexNoise from LegacyRandomSource(seed).consumeCount(17292).
/// Returns 0 on success.
#[no_mangle]
pub extern "C" fn end26_setup(
    seed_lo: i32, seed_hi: i32, base_noise_root: i32,
    end_stone: i32, air: i32,
) -> i32 {
    unsafe {
        SEED = ((seed_hi as u32 as u64) << 32) | (seed_lo as u32 as u64);
        BASE_ROOT = base_noise_root;
        END_STONE = end_stone as u16;
        AIR = air as u16;
        let mut rng = LegacyRandom::new(SEED);
        rng.consume_count(17292);
        ISLAND_NOISE = Some(SimplexNoise::new(&mut rng));
        let mut i = 0;
        while i < GRID_N {
            GRID[i] = 0.0;
            i += 1;
        }
        READY = true;
    }
    0
}

/// Generate one End chunk: u16 blocks[16*256*16] + u8 biomes[64*16] = 1024.
#[no_mangle]
pub extern "C" fn end26_chunk(
    cx: i32, cz: i32, out_blocks: i32, out_biomes: i32,
) -> i32 {
    unsafe {
        if !READY {
            return -1;
        }
        let blocks = as_ptr(out_blocks) as *mut u16;
        let biomes = as_ptr(out_biomes) as *mut u8;
        if blocks.is_null() || biomes.is_null() {
            return -2;
        }
        let base_x = cx.wrapping_mul(16);
        let base_z = cz.wrapping_mul(16);

        // --- 1. density on the 8 x 4 x 8 interpolation corner grid ---
        // Corner coordinates are base + ix*8, iy*4, base + iz*8 (chunk base
        // is a multiple of 16, and Interpolated263 aligns corners to
        // floorMod(x, cell) = 0). The island slab depends only on (x, z), so
        // evaluate it once per xz corner; y runs 0..=256 (cell_y = 4).
        let mut ix = 0usize;
        while ix < GRID_X {
            let x = base_x + (ix as i32) * 8;
            let mut iz = 0usize;
            while iz < GRID_Z {
                let z = base_z + (iz as i32) * 8;
                let islands = islands_at(x, z);
                let mut iy = 0usize;
                while iy < GRID_Y {
                    let y = (iy as i32) * 4;
                    GRID[(iy * GRID_Z + iz) * GRID_X + ix] =
                        end_inner(x, y, z, islands);
                    iy += 1;
                }
                iz += 1;
            }
            ix += 1;
        }

        // --- 2. trilinear interpolation + squeeze -> blocks (y 0..255) ---
        let mut lz = 0i32;
        while lz < 16 {
            let iz0 = (lz >> 3) as usize; // 0 for lz 0..7, 1 for lz 8..15
            let fz = ((lz & 7) as f32) * 0.125f32;
            let mut lx = 0i32;
            while lx < 16 {
                let ix0 = (lx >> 3) as usize;
                let fx = ((lx & 7) as f32) * 0.125f32;
                let base = (lx + lz * 16) as usize;
                let mut iy = 0i32;
                while iy < HEIGHT {
                    let my = iy & 3;
                    let gy0 = (iy >> 2) as usize;
                    let fy = (my as f32) * 0.25f32;
                    let d = if (lx & 7) == 0 && my == 0 && (lz & 7) == 0 {
                        GRID[(gy0 * GRID_Z + iz0) * GRID_X + ix0]
                    } else {
                        let at = |ax: usize, ay: usize, az: usize| -> f32 {
                            GRID[(ay * GRID_Z + az) * GRID_X + ax]
                        };
                        let c000 = at(ix0, gy0, iz0);
                        let c100 = at(ix0 + 1, gy0, iz0);
                        let c010 = at(ix0, gy0 + 1, iz0);
                        let c110 = at(ix0 + 1, gy0 + 1, iz0);
                        let c001 = at(ix0, gy0, iz0 + 1);
                        let c101 = at(ix0 + 1, gy0, iz0 + 1);
                        let c011 = at(ix0, gy0 + 1, iz0 + 1);
                        let c111 = at(ix0 + 1, gy0 + 1, iz0 + 1);
                        let x00 = flerp32(c000, c100, fx);
                        let x10 = flerp32(c010, c110, fx);
                        let x01 = flerp32(c001, c101, fx);
                        let x11 = flerp32(c011, c111, fx);
                        flerp32(
                            flerp32(x00, x10, fy),
                            flerp32(x01, x11, fy),
                            fz,
                        )
                    };
                    let dens = squeeze(d);
                    let state = if dens > 0.0 { END_STONE } else { AIR };
                    *blocks.add(base + (iy as usize) * 256) = state;
                    iy += 1;
                }
                lx += 1;
            }
            lz += 1;
        }

        // --- 3. biomes: 4 x 4 quart cells per 16-block y section, y 0..255 ---
        // The End biome source is y-independent (erosion ignores y), so
        // evaluate the 16 xz quart cells once and copy across all 64 y cells.
        let mut column_biomes = [0u8; 16];
        let mut qz = 0i32;
        while qz < 4 {
            let wz = base_z + qz * 4;
            let mut qx = 0i32;
            while qx < 4 {
                let wx = base_x + qx * 4;
                column_biomes[(qz * 4 + qx) as usize] = end_biome_at(wx, wz) as u8;
                qx += 1;
            }
            qz += 1;
        }
        let mut iy_cell = 0i32;
        while iy_cell < HEIGHT / 4 {
            let row = (iy_cell * 16) as usize;
            let mut i = 0usize;
            while i < 16 {
                *biomes.add(row + i) = column_biomes[i];
                i += 1;
            }
            iy_cell += 1;
        }
    }
    0
}
