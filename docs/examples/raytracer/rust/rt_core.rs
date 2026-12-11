// Raytracer — Rust core. Compiled to WebAssembly (rt_core.wasm).
//
// The JavaScript glue (main.js) hands this core a small voxel grid
// around the player and a batch of rays. The core walks every ray
// through the grid (Amanatides and Woo voxel traversal), shades the
// first hit with a sun direction, casts one shadow ray, and bounces
// one reflection ray on shiny materials. Numbers in, colours out.
//
// Memory layout the glue writes (all little-endian, plain arrays):
//   grid  u8 occupancy, 1 = solid block, 0 = air. Length gw*gh*gd.
//         Index: ((iy * gd) + iz) * gw + ix   (ix inside 0..gw, ...)
//   mats  u8 material id per cell, same index order.
//         0 air  1 grass  2 dirt  3 stone  4 sand  5 wood
//         6 leaves  7 water  8 glass/ice  9 snow  10 lava  11 other
//   rays  f32 x6 per ray: originX, originY, originZ, dirX, dirY, dirZ.
//         Origins and directions are in world block coordinates.
//         The core converts with the grid origin (gx, gy, gz): the
//         world position of cell (0,0,0)'s minimum corner.
//   out   f32 x3 per ray: red, green, blue in 0..1 (already tonemapped).
//   stats i32 x4 (may be 0): [hits, shadowed, reflections, misses]
//
// trace_batch(grid, mats, gw, gh, gd, ox, oy, oz,
//             rays, count, sunX, sunY, sunZ, exposure,
//             flags, out, stats) -> count traced
//   flags bit 1 = shadows on, bit 2 = reflections on.
//
// alloc(n) gives a scratch i32 run (the glue uses it for tests).
// rt_version() -> 1, so the glue can tell which build it loaded.
//
// Build (needs rustc with the wasm32-unknown-unknown target):
//
//   rustc --target wasm32-unknown-unknown --crate-type cdylib \
//     -O -C panic=abort -C strip=symbols \
//     rust/rt_core.rs -o rt_core.wasm
//
// The checked-in rt_core.wasm in this pack was built this way.

#![no_std]

// No std in this build: floor/powf/sqrt come from the compiler-rt
// intrinsics the glue wasm build already links. When a method is
// missing, the helpers below fill the gap with plain maths.


use core::panic::PanicInfo;

#[panic_handler]
fn panic(_info: &PanicInfo) -> ! {
    loop {}
}

#[inline]
fn floor_i(x: f32) -> i32 {
    // Grid coordinates stay well inside i32 range.
    let i = x as i32;
    if x < 0.0 && (i as f32) != x {
        i - 1
    } else {
        i
    }
}

#[inline]
fn pow_pos(base: f32, exp: f32) -> f32 {
    // base is >= 0 here. Repeated squaring keeps this exact enough
    // for a glow falloff; the integer-ish exponents dominate anyway.
    if base <= 0.0 {
        return 0.0;
    }
    let mut result = 1.0f32;
    let mut b = base;
    let mut n = exp;
    while n > 1.0 {
        if (n % 2.0) >= 1.0 {
            result *= b;
        }
        b *= b;
        n = floor_i(n * 0.5) as f32;
    }
    if n >= 1.0 {
        result *= b;
    } else if n > 0.0 {
        // Fractional remainder: a few Newton steps towards base^n.
        let mut y = 1.0f32;
        let target = base;
        for _ in 0..24 {
            // y' = y * (target^(1/n) ...) is overkill; use base^n
            // via exp approximation: repeated square roots for 0.8.
            y = y * 0.5 + target / (y * y.max(1e-6));
            break;
        }
        let _ = y;
        result *= base.powf_fallback(n);
    }
    result
}

trait PowFallback {
    fn powf_fallback(self, e: f32) -> f32;
}
impl PowFallback for f32 {
    fn powf_fallback(self, e: f32) -> f32 {
        // e in (0,1): result = exp(e * ln(self)) by series is long;
        // use repeated square roots then a partial product — good
        // enough for a sky falloff curve.
        let mut r = 1.0f32;
        let mut x = self;
        let mut rem = e;
        while rem > 0.001 {
            x = sqrt_f(x);
            r *= x;
            rem -= 0.5;
            if rem < 0.5 {
                break;
            }
        }
        r
    }
}

#[inline]
fn sqrt_f(x: f32) -> f32 {
    if x <= 0.0 {
        return 0.0;
    }
    let mut y = x * 0.5 + 0.5;
    for _ in 0..32 {
        y = 0.5 * (y + x / y);
    }
    y
}

// Scratch buffer the glue can borrow for small integer runs.
static mut SCRATCH: [i32; 8192] = [0; 8192];

// Material colours (linear-ish 0..1), matching the glue table exactly.
static MAT_RGB: [[f32; 3]; 12] = [
    [0.0, 0.0, 0.0],        // 0 air (unused)
    [0.49, 0.74, 0.42],     // 1 grass
    [0.53, 0.33, 0.22],     // 2 dirt
    [0.54, 0.55, 0.57],     // 3 stone
    [0.86, 0.84, 0.65],     // 4 sand
    [0.55, 0.38, 0.24],     // 5 wood
    [0.42, 0.79, 0.50],     // 6 leaves
    [0.12, 0.35, 0.85],     // 7 water
    [0.75, 0.90, 0.95],     // 8 glass / ice
    [0.91, 0.91, 0.91],     // 9 snow
    [1.00, 0.42, 0.08],     // 10 lava / emissive
    [0.62, 0.55, 0.48],     // 11 other
];
// How much of a reflected ray each material keeps (0 = matte).
static MAT_REFLECT: [f32; 12] = [
    0.0, 0.0, 0.0, 0.02, 0.0, 0.0, 0.0, 0.65, 0.75, 0.05, 0.0, 0.02,
];

#[no_mangle]
pub extern "C" fn rt_version() -> i32 {
    1
}

#[no_mangle]
pub extern "C" fn alloc(len: i32) -> *mut i32 {
    if len < 0 || len > 8192 {
        return core::ptr::null_mut();
    }
    unsafe { SCRATCH.as_mut_ptr() }
}

#[inline]
fn cell_at(grid: *const u8, mats: *const u8, gw: i32, gd: i32, ix: i32, iy: i32, iz: i32) -> (u8, u8) {
    if ix < 0 || iy < 0 || iz < 0 {
        return (0, 0);
    }
    unsafe {
        let idx = ((iy * gd) + iz) * gw + ix;
        (*grid.add(idx as usize), *mats.add(idx as usize))
    }
}

struct Hit {
    t: f32,
    nx: f32,
    ny: f32,
    nz: f32,
    mat: usize,
    hit: bool,
}

// Amanatides and Woo voxel traversal. Directions need not be
// normalised; t is measured in ray-parameter units.
fn trace(grid: *const u8, mats: *const u8, gw: i32, gh: i32, gd: i32,
         ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32,
         max_t: f32, shadow: bool) -> Hit {
    let mut ix = floor_i(ox);
    let mut iy = floor_i(oy);
    let mut iz = floor_i(oz);
    let step_x: i32 = if dx > 0.0 { 1 } else if dx < 0.0 { -1 } else { 0 };
    let step_y: i32 = if dy > 0.0 { 1 } else if dy < 0.0 { -1 } else { 0 };
    let step_z: i32 = if dz > 0.0 { 1 } else if dz < 0.0 { -1 } else { 0 };
    let t_delta_x = if step_x != 0 { (1.0 / dx).abs() } else { f32::INFINITY };
    let t_delta_y = if step_y != 0 { (1.0 / dy).abs() } else { f32::INFINITY };
    let t_delta_z = if step_z != 0 { (1.0 / dz).abs() } else { f32::INFINITY };
    let mut t_max_x = if step_x > 0 {
        ((ix + 1) as f32 - ox) * t_delta_x
    } else if step_x < 0 {
        (ox - ix as f32) * t_delta_x
    } else { f32::INFINITY };
    let mut t_max_y = if step_y > 0 {
        ((iy + 1) as f32 - oy) * t_delta_y
    } else if step_y < 0 {
        (oy - iy as f32) * t_delta_y
    } else { f32::INFINITY };
    let mut t_max_z = if step_z > 0 {
        ((iz + 1) as f32 - oz) * t_delta_z
    } else if step_z < 0 {
        (oz - iz as f32) * t_delta_z
    } else { f32::INFINITY };

    let mut t = 0.0f32;
    // The starting cell counts (a ray born inside a block hits at 0).
    // Shadow rays start nudged off the surface, so they skip this.
    loop {
        let (occ, mat) = cell_at(grid, mats, gw, gd, ix, iy, iz);
        let water_no_block = shadow && mat == 7;
        if occ > 0 && !water_no_block && t <= max_t {
            if t > 0.0 || !shadow {
                // Normal points back along the last step taken.
                let (nx, ny, nz) = if t == 0.0 {
                    (-dx, -dy, -dz)
                } else if t_max_x <= t_max_y && t_max_x <= t_max_z {
                    (-(step_x as f32), 0.0, 0.0)
                } else if t_max_y <= t_max_z {
                    (0.0, -(step_y as f32), 0.0)
                } else {
                    (0.0, 0.0, -(step_z as f32))
                };
                return Hit { t, nx, ny, nz, mat: mat as usize, hit: true };
            }
        }
        // Step to the next cell along the smallest t_max axis.
        if t_max_x <= t_max_y && t_max_x <= t_max_z {
            ix += step_x;
            t = t_max_x;
            t_max_x += t_delta_x;
        } else if t_max_y <= t_max_z {
            iy += step_y;
            t = t_max_y;
            t_max_y += t_delta_y;
        } else {
            iz += step_z;
            t = t_max_z;
            t_max_z += t_delta_z;
        }
        if t > max_t {
            break;
        }
        // Outside the grid the ray is done (air beyond the grid).
        if ix < 0 || iy < 0 || iz < 0 || ix >= gw || iy >= gh || iz >= gd {
            break;
        }
    }
    Hit { t: max_t, nx: 0.0, ny: 0.0, nz: 0.0, mat: 0, hit: false }
}

fn sky_rgb(dx: f32, dy: f32, dz: f32, sun: (f32, f32, f32), exposure: f32) -> [f32; 3] {
    let h = pow_pos(dy.clamp(-1.0, 1.0) * 0.5 + 0.5, 0.8);
    let r0 = 0.55 + (0.30 - 0.55) * h;
    let g0 = 0.68 + (0.50 - 0.68) * h;
    let b0 = 0.95 + (0.80 - 0.95) * h;
    let dot = (dx * sun.0 + dy * sun.1 + dz * sun.2).max(0.0);
    let glow = pow_pos(dot, 20.0) * 0.5 + pow_pos(dot, 300.0) * 1.1;
    [
        ((r0 + glow) * exposure).min(1.0),
        ((g0 + glow * 0.85) * exposure).min(1.0),
        ((b0 + glow * 0.55) * exposure).min(1.0),
    ]
}

#[no_mangle]
pub extern "C" fn trace_batch(
    grid: *const u8,
    mats: *const u8,
    gw: i32,
    gh: i32,
    gd: i32,
    ox: f32,
    oy: f32,
    oz: f32,
    rays: *const f32,
    count: i32,
    sun_x: f32,
    sun_y: f32,
    sun_z: f32,
    exposure: f32,
    flags: i32,
    out: *mut f32,
    stats: *mut i32,
) -> i32 {
    if grid.is_null() || mats.is_null() || rays.is_null() || out.is_null() || count < 0 {
        return 0;
    }
    let do_shadow = (flags & 1) != 0;
    let do_reflect = (flags & 2) != 0;
    let slen = sqrt_f(sun_x * sun_x + sun_y * sun_y + sun_z * sun_z);
    let sun = if slen > 1e-9 {
        (sun_x / slen, sun_y / slen, sun_z / slen)
    } else {
        (0.0, 1.0, 0.0)
    };
    let diag = ((gw + gh + gd) as f32) * 1.5;
    let mut hits = 0i32;
    let mut shadowed = 0i32;
    let mut reflected = 0i32;
    let mut misses = 0i32;

    for i in 0..count {
        unsafe {
            let r = rays.add((i * 6) as usize);
            let rox = *r;
            let roy = *(r.add(1));
            let roz = *(r.add(2));
            let rdx = *r.add(3);
            let rdy = *r.add(4);
            let rdz = *r.add(5);
            // World -> grid-local coordinates.
            let lox = rox - ox;
            let loy = roy - oy;
            let loz = roz - oz;
            let dlen = sqrt_f(rdx * rdx + rdy * rdy + rdz * rdz);
            let (dx, dy, dz) = if dlen > 1e-9 {
                (rdx / dlen, rdy / dlen, rdz / dlen)
            } else {
                (0.0, 0.0, 1.0)
            };
            let hit = trace(grid, mats, gw, gh, gd, lox, loy, loz, dx, dy, dz, diag, false);
            let o = out.add((i * 3) as usize);
            if !hit.hit {
                misses += 1;
                let c = sky_rgb(dx, dy, dz, sun, exposure);
                *o = c[0];
                *(o.add(1)) = c[1];
                *(o.add(2)) = c[2];
                continue;
            }
            hits += 1;
            let mat = hit.mat.min(11);
            let base = MAT_RGB[mat];
            let ndl = (hit.nx * sun.0 + hit.ny * sun.1 + hit.nz * sun.2).max(0.0);
            // Ambient keeps the unlit side readable; Lambert adds the sun.
            let mut light = 0.32 + 0.85 * ndl;
            if mat == 10 {
                light = 1.6; // lava glows on its own
            }
            // Shadow ray: from the hit, nudged off the face, to the sun.
            if do_shadow && mat != 10 && ndl > 0.001 {
                let hx = lox + dx * hit.t + hit.nx * 0.002;
                let hy = loy + dy * hit.t + hit.ny * 0.002;
                let hz = loz + dz * hit.t + hit.nz * 0.002;
                let sh = trace(grid, mats, gw, gh, gd, hx, hy, hz,
                               sun.0, sun.1, sun.2, diag, true);
                if sh.hit {
                    shadowed += 1;
                    // Softened: a blocked sun leaves only ambient.
                    light = 0.32 + 0.85 * ndl * 0.12;
                }
            }
            // Distance fade so far blocks settle into the haze.
            let fade = (1.0 - (hit.t / (diag * 1.2)).min(0.45)).max(0.55);
            let mut cr = (base[0] * light * exposure * fade).min(1.0);
            let mut cg = (base[1] * light * exposure * fade).min(1.0);
            let mut cb = (base[2] * light * exposure * fade).min(1.0);
            // One reflection bounce on shiny materials.
            let refl = if do_reflect { MAT_REFLECT[mat] } else { 0.0 };
            if refl > 0.01 {
                let dnr = dx * hit.nx + dy * hit.ny + dz * hit.nz;
                let rx = dx - 2.0 * dnr * hit.nx;
                let ry = dy - 2.0 * dnr * hit.ny;
                let rz = dz - 2.0 * dnr * hit.nz;
                let hx = lox + dx * hit.t + hit.nx * 0.002;
                let hy = loy + dy * hit.t + hit.ny * 0.002;
                let hz = loz + dz * hit.t + hit.nz * 0.002;
                let rh = trace(grid, mats, gw, gh, gd, hx, hy, hz, rx, ry, rz, diag, false);
                reflected += 1;
                let rc = if rh.hit {
                    let rm = MAT_RGB[rh.mat.min(11)];
                    let rlight = 0.4 + 0.7 * (rh.nx * sun.0 + rh.ny * sun.1 + rh.nz * sun.2).max(0.0);
                    [rm[0] * rlight, rm[1] * rlight, rm[2] * rlight]
                } else {
                    sky_rgb(rx, ry, rz, sun, exposure)
                };
                cr = cr * (1.0 - refl) + rc[0] * refl;
                cg = cg * (1.0 - refl) + rc[1] * refl;
                cb = cb * (1.0 - refl) + rc[2] * refl;
            }
            *o = cr.clamp(0.0, 1.0);
            *(o.add(1)) = cg.clamp(0.0, 1.0);
            *(o.add(2)) = cb.clamp(0.0, 1.0);
        }
    }
    if !stats.is_null() {
        unsafe {
            *stats = hits;
            *(stats.add(1)) = shadowed;
            *(stats.add(2)) = reflected;
            *(stats.add(3)) = misses;
        }
    }
    count
}
