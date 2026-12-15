// end.rs — 26.3 End terrain stage in Rust (end26_*).
//
// Standalone, deterministic implementation of the 26.3 End dimension from the
// datapack fixtures in tests/fixtures/263-data:
//
//   noise_settings/end.json:
//     noise {height:128, min_y:0}, sea_level 0, default_block end_stone,
//     default_fluid air, material_rule minecraft:end, no aquifers, no biomes
//     with carvers (all five End biomes have carvers: [] -> 26.3 End has NO
//     cave/canyon carvers at all).
//   final_density =
//     add(squeeze(interpolated(cell_xz=8, cell_y=4,
//        mul(blend_density(lerp(grad_y(4..32, 0..1), -0.234375,
//          lerp(grad_y(56..312, 1..0), -23.4375,
//            end/sloped_cheese))), 0.64))), beardifier=0)
//   sloped_cheese = add(max(end/islands, end_outer_islands),
//                       end/base_3d_noise)
//   end/base_3d_noise = old_blended_noise(xz_scale 0.25, y_scale 0.25,
//                       xz_factor 80, y_factor 160, smear_scale_multiplier 4)
//   end/islands = cache(max(
//     slice(y=0, mul(sub(clamp(100 - euclidean_distance_to_origin, -100, 80),
//                        8), 0.0078125)),
//     end_outer_islands))
//   material_rule/end.json = block end_stone (unconditional).
//
// Blending (`blend_density`) is the identity for a new world (blend_alpha = 1,
// blend_offset = 0), as in density263.js. `beardifier` is 0 (no structure
// pieces feed it). Java float rounding is preserved through the density tree;
// the base 3D noise is sampled from the d263 op interpreter, which implements
// old_blended_noise bit-identically to our JS noise263/density263 code.
//
// Diffed vs new:
//   * There is no 26.3 End generator in JS (app/js/local/endergen.js is the
//     legacy 1.8-shaped generator and is not comparable), and
//     density263.js stubs EndOuterIslands as 0. So this module is NEW /
//     deterministic snapshot-tested, not JS-diffed.
//   * Main-island formula, gradients, interpolation and squeeze follow the
//     fixture and density263.js exactly.
//   * `end_outer_islands` has no parameters in the fixture and no JS
//     implementation. The deterministic outer-island field below (seeded
//     value-noise island field active beyond ~700 blocks from the origin) is
//     a 26.3-shaped approximation, documented in `outer_density`. It is a
//     pure function of (seed, x, y, z).
//   * Biomes: fixture biome-parameters.json has no `minecraft:end` list and
//     there is no JS 26.3 End biome source. Main-island quart cells are
//     `the_end` (id 58); outer cells split deterministically into the four
//     outer End biomes by hashed 256-block regions (end_highlands 18,
//     end_midlands 19, small_end_islands 45, end_barrens 17). This is an
//     approximation, documented in `end_biome_at`.
//
// ABI (no allocator; caller-supplied linear memory):
//   end26_version() -> i32
//   end26_setup(seed_lo, seed_hi, base_noise_root, end_stone, air) -> i32
//       base_noise_root is a d263 op index for `minecraft:end/base_3d_noise`
//       (harness installs d263 tables with d263Setup). If < 0 a deterministic
//       internal value-noise fallback is used.
//   end26_chunk(cx, cz, out_blocks, out_biomes) -> i32
//       out_blocks: u16[16 * 128 * 16], index lx + lz*16 + iy*256
//       out_biomes: u8[32 * 16], index ((iyCell * 4 + qz) * 4 + qx)
#![allow(static_mut_refs)]

use crate::d263;

const HEIGHT: i32 = 128;
const GRID_X: usize = 3; // cell_xz = 8 -> x = base, base+8, base+16
const GRID_Y: usize = 33; // cell_y = 4 -> y = 0, 4, ..., 128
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
// deterministic hash / value noise (seed-dependent, used by outer islands,
// the biome split and the base-noise fallback)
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
fn hash2(x: i32, z: i32, seed: u64) -> f64 {
    let h = seed
        ^ (x as i64 as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (z as i64 as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
    ((mix64(h) >> 11) as f64) * (1.0 / 9007199254740992.0)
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

/// Smooth 2D value noise in [0, 1).
fn value2(x: f64, z: f64, seed: u64) -> f64 {
    let xi = x.floor() as i32;
    let zi = z.floor() as i32;
    let tx = smooth(x - xi as f64);
    let tz = smooth(z - zi as f64);
    let a = hash2(xi, zi, seed);
    let b = hash2(xi + 1, zi, seed);
    let c = hash2(xi, zi + 1, seed);
    let d = hash2(xi + 1, zi + 1, seed);
    flerp_t(flerp_t(a, b, tx), flerp_t(c, d, tx), tz)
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
// end/islands: main island + outer islands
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

/// Deterministic 26.3-shaped outer islands (`minecraft:end_outer_islands`).
///
/// The fixture names the function but carries no parameters, and our JS
/// density263.js stub returns 0, so there is no bit-exact reference. This
/// implementation is a pure function of (seed, x, y, z):
///   * inactive (-1.5) inside 700 blocks of the origin, fading in to full
///     strength by 1100 blocks (the main island owns the center);
///   * two seeded smooth value-noise fields (wavelengths ~220 and ~91 blocks)
///     select island cores above a threshold;
///   * each core gets a top height of 60..76 blocks and a steep vertical
///     density falloff, giving solid islands with a flat-ish top and a
///     solid body below y=56, sparser further from the center.
#[inline(always)]
fn outer_density(x: i32, y: i32, z: i32, seed: u64) -> f32 {
    let xf = x as f64;
    let zf = z as f64;
    let r = (xf * xf + zf * zf).sqrt();
    if r < 700.0 {
        return -1.5;
    }
    let fade = ((r - 700.0) / 400.0).min(1.0);
    let s = seed;
    let n1 = value2(xf * 0.0045, zf * 0.0045, s ^ 0x51ed_270b) * 2.0 - 1.0;
    let n2 = value2(xf * 0.011, zf * 0.011, s ^ 0x2f0d_1b3f) * 2.0 - 1.0;
    let p = n1 * 0.75 + n2 * 0.25 + 0.08;
    let threshold = 0.30;
    if p <= threshold {
        return -1.5;
    }
    let core = (p - threshold) / (1.0 - threshold); // 0..1 near island center
    let top = 60.0 + core * 16.0;
    let d = ((top - y as f64) * 0.35 + n2 * 0.30) * fade;
    d as f32
}

#[inline(always)]
fn sloped_cheese(x: i32, y: i32, z: i32) -> f32 {
    let main = main_islands(x, z);
    let outer = outer_density(x, y, z, unsafe { SEED });
    let islands = main.max(outer);
    let base = unsafe { base_noise(x, y, z) };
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
fn end_inner(x: i32, y: i32, z: i32) -> f32 {
    let sloped = sloped_cheese(x, y, z);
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
// biomes
// ---------------------------------------------------------------------------

/// Biome id for a quart cell. Main-island cells (center within 100 blocks of
/// the origin) are `the_end` (58). Outer cells use a deterministic hashed
/// 256-block region split into the four outer End biomes. This is an
/// approximation (see file header) but deterministic and covers all 26.3 End
/// biome ids.
#[inline(always)]
unsafe fn end_biome_at(wx: i32, wz: i32) -> i32 {
    let xf = wx as f64;
    let zf = wz as f64;
    if xf * xf + zf * zf <= 100.0 * 100.0 {
        return BIOME_THE_END;
    }
    let rx = fldiv(wx, 256);
    let rz = fldiv(wz, 256);
    let h = mix64(
        SEED ^ (rx as i64 as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
            ^ (rz as i64 as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F),
    );
    match h & 3 {
        0 => BIOME_END_HIGHLANDS,
        1 => BIOME_END_MIDLANDS,
        2 => BIOME_SMALL_END_ISLANDS,
        _ => BIOME_END_BARRENS,
    }
}

// ---------------------------------------------------------------------------
// exports
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn end26_version() -> i32 {
    1
}

/// Install seed, base-noise root op index and state ids. Returns 0 on success.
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
        READY = true;
        let mut i = 0;
        while i < GRID_N {
            GRID[i] = 0.0;
            i += 1;
        }
    }
    0
}

/// Generate one End chunk: u16 blocks[16*128*16] + u8 biomes[512].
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
        // floorMod(x, cell) = 0). Cache the inner density per corner.
        let mut ix = 0usize;
        while ix < GRID_X {
            let x = base_x + (ix as i32) * 8;
            let mut iz = 0usize;
            while iz < GRID_Z {
                let z = base_z + (iz as i32) * 8;
                let mut iy = 0usize;
                while iy < GRID_Y {
                    let y = (iy as i32) * 4;
                    GRID[(iy * GRID_Z + iz) * GRID_X + ix] = end_inner(x, y, z);
                    iy += 1;
                }
                iz += 1;
            }
            ix += 1;
        }

        // --- 2. trilinear interpolation + squeeze -> blocks ---
        let mut lz = 0i32;
        while lz < 16 {
            let z = base_z + lz;
            let mz = z.rem_euclid(8);
            let iz0 = (mz >> 3) as usize; // 0 for lz 0..7, 1 for lz 8..15
            let fz = (mz as f32) * 0.125f32;
            let mut lx = 0i32;
            while lx < 16 {
                let x = base_x + lx;
                let mx = x.rem_euclid(8);
                let ix0 = (mx >> 3) as usize;
                let fx = (mx as f32) * 0.125f32;
                let base = (lx + lz * 16) as usize;
                let mut iy = 0i32;
                while iy < HEIGHT {
                    let my = iy & 3;
                    let gy0 = (iy >> 2) as usize;
                    let fy = (my as f32) * 0.25f32;
                    let d = if mx == 0 && my == 0 && mz == 0 {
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

        // --- 3. biomes: 4 x 4 quart cells per 16-block y section ---
        let mut sy = 0i32;
        while sy < HEIGHT / 16 {
            let mut qy = 0i32;
            while qy < 4 {
                let iy_cell = sy * 4 + qy;
                let mut qz = 0i32;
                while qz < 4 {
                    let wz = base_z + qz * 4;
                    let mut qx = 0i32;
                    while qx < 4 {
                        let wx = base_x + qx * 4;
                        let bi = ((iy_cell * 4 + qz) * 4 + qx) as usize;
                        *biomes.add(bi) = end_biome_at(wx, wz) as u8;
                        qx += 1;
                    }
                    qz += 1;
                }
                qy += 1;
            }
            sy += 1;
        }
    }
    0
}
