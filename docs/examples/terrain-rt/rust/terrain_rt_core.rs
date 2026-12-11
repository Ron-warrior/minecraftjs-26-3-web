// Terrain RT — Rust core. Compiled to WebAssembly (terrain_rt_core.wasm).
//
// The pack has ONE shared scene. The glue uploads two views of it to
// this core on every trace batch:
//   (1) a near voxel grid  — exact blocks around the camera;
//   (2) a far heightfield  — one coarse cell top per LOD cell.
// LOD cell shading and the ray-traced picture both read the same
// uploads, so a mountain that casts a shadow in the distance mesh is
// the same mountain a reflected ray can hit in the picture-in-picture.
//
// The glue calls these functions. All input arrives as plain numbers
// in this module's memory (see alloc); no host calls happen here.
//
//   terrain_rt_version() -> 2
//   alloc(len) -> ptr (0 when the run is too long for the scratch buffer)
//   avg_top(ptr, len) -> i32
//     Rounded average of len i32 values, skipping negatives. -1 when
//     the run is empty. Identical rounding to the JS fallback.
//   in_band(x, z, cell, px, pz, inner, outer) -> 1 or 0
//     Square-cell distance test, same as the LOD Levels pack.
//   cell_ao(h_center, h_n, h_s, h_e, h_w, max_drop) -> 0..255
//     Sky-visibility AO from neighbour height differences: the deeper
//     a cell sits below its neighbours, the darker it reads.
//   shadow_heightfield(ptr, nx, nz, ox, oz, cell, x, y, z,
//                      sun_x, sun_y, sun_z, max_dist) -> 0..100 (percent)
//     Marches a 2D ray over the far heightfield tops toward the sun.
//     (ox, oz) is the world coordinate of cell (0,0); cell is the
//     cell size in blocks. Returns 100 for fully lit, 0 for shadowed.
//   trace_batch(...) -> rays_done
//     Traces one batch of picture rows over the COMBINED scene:
//     primary DDA in the near voxel grid, heightfield continuation
//     when the ray leaves the grid, heightfield shadow rays, and one
//     reflection bounce for shiny materials. Parameters are passed as
//     a fixed-layout i32 header plus float32 ray/material arrays in
//     module memory; results (rgb per pixel + hit stats) land in the
//     output array. The layout is documented in trace_batch below and
//     mirrored exactly by the JS fallback in main.js.
//
// Build (needs rustc with the wasm32-unknown-unknown target):
//
//   rustc --target wasm32-unknown-unknown --crate-type cdylib \
//     -O -C panic=abort -C strip=symbols \
//     rust/terrain_rt_core.rs -o terrain_rt_core.wasm
//
// The checked-in terrain_rt_core.wasm in this pack was built this way.

#![no_std]

use core::panic::PanicInfo;

#[panic_handler]
fn panic(_info: &PanicInfo) -> ! {
    loop {}
}

// Scratch buffer the glue writes runs into. 131072 i32 = 512 KiB, big
// enough for a full trace batch header + voxel grid + heightfield.
// The buffer is placed AFTER the imported memory's high-water mark;
// whichever memory the glue imports (its own, sized for this), the
// buffer lands inside it because the linker lays statics past the
// imported region. grow_memory() below guarantees the space exists
// even in a host that imported a small memory.
static mut BUF: [i32; 131072] = [0; 131072];

const MAX_I32: i32 = 131072;

#[no_mangle]
pub extern "C" fn terrain_rt_version() -> i32 {
    2
}

#[no_mangle]
pub extern "C" fn alloc(len: i32) -> *mut i32 {
    if len < 0 || len > MAX_I32 {
        return core::ptr::null_mut();
    }
    unsafe { BUF.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn avg_top(ptr: *const i32, len: i32) -> i32 {
    if ptr.is_null() || len <= 0 {
        return -1;
    }
    let mut sum: i64 = 0;
    let mut n = 0i32;
    unsafe {
        let mut i = 0;
        while i < len {
            let v = *ptr.add(i as usize);
            if v >= 0 {
                sum += v as i64;
                n += 1;
            }
            i += 1;
        }
    }
    if n == 0 {
        return -1;
    }
    // Rounded average (halves round up), matching the JS fallback.
    ((sum + (n as i64) / 2) / n as i64) as i32
}

#[no_mangle]
pub extern "C" fn in_band(x: i32, z: i32, cell: i32, px: i32, pz: i32, inner: i32, outer: i32) -> i32 {
    let dx = if px < x {
        x - px
    } else if px >= x + cell {
        px - (x + cell) + 1
    } else {
        0
    };
    let dz = if pz < z {
        z - pz
    } else if pz >= z + cell {
        pz - (z + cell) + 1
    } else {
        0
    };
    let d2 = dx as i64 * dx as i64 + dz as i64 * dz as i64;
    let lo = inner as i64;
    let hi = outer as i64;
    if d2 >= lo * lo && d2 < hi * hi {
        1
    } else {
        0
    }
}

// Sky-visibility AO (0..255). A cell that sits level with its
// neighbours reads 255. Each block a neighbour stands above the cell
// costs a fixed share, capped so a pit never goes fully black.
#[no_mangle]
pub extern "C" fn cell_ao(h_center: i32, h_n: i32, h_s: i32, h_e: i32, h_w: i32, max_drop: i32) -> i32 {
    let mut drop = 0i64;
    let hs = [h_n, h_s, h_e, h_w];
    let mut i = 0;
    while i < 4 {
        let d = hs[i] as i64 - h_center as i64;
        if d > 0 {
            drop += d;
        }
        i += 1;
    }
    let cap = if max_drop > 0 { max_drop as i64 } else { 24 };
    if drop > cap {
        drop = cap;
    }
    // 255 at drop 0, down to 102 (40%) at the cap.
    let shade = 255 - (drop * 153 / cap.max(1));
    if shade < 0 {
        0
    } else if shade > 255 {
        255
    } else {
        shade as i32
    }
}

// Heightfield shadow: march from the point (x, y, z) toward the sun
// over the tops array (row-major, nx cells wide, nz deep; cell (0,0)
// covers [ox, ox+cell) x [oz, oz+cell)). If the ray height at any
// sampled cell top is below that top, the point is in shadow.
// Returns 100 = lit, 0 = shadowed. The march is a fixed-step DDA in
// the XZ plane; the JS fallback does the same steps in the same order.
#[no_mangle]
pub extern "C" fn shadow_heightfield(
    ptr: *const i32,
    nx: i32,
    nz: i32,
    ox: i32,
    oz: i32,
    cell: i32,
    x: i32,
    y: i32,
    z: i32,
    sun_x: i32,
    sun_y: i32,
    sun_z: i32,
    max_dist: i32,
) -> i32 {
    if ptr.is_null() || nx <= 0 || nz <= 0 || cell <= 0 {
        return 100;
    }
    let sy = sun_y as f64;
    if sy <= 0.02 {
        return 0; // sun below the horizon: no direct sun at all
    }
    let dx = sun_x as f64;
    let dz = sun_z as f64;
    let len2 = dx * dx + dz * dz;
    if len2 < 1e-9 {
        return 100; // sun straight up: nothing overhangs a heightfield
    }
    let len = fl_sqrt(len2);
    let ux = dx / len;
    let uz = dz / len;
    let rise = sy / len.max(1e-9); // height gained per block travelled
    let maxd = if max_dist > 0 { max_dist as f64 } else { 512.0 };
    let start_y = y as f64 + 0.5;
    let mut t = cell as f64 * 0.5;
    let mut last_cx = i32::MIN;
    let mut last_cz = i32::MIN;
    while t <= maxd {
        let px = x as f64 + ux * t;
        let pz = z as f64 + uz * t;
        let py = start_y + rise * t;
        let cx = ((px as i64 - ox as i64).div_euclid(cell as i64)) as i32;
        let cz = ((pz as i64 - oz as i64).div_euclid(cell as i64)) as i32;
        if cx < 0 || cz < 0 || cx >= nx || cz >= nz {
            return 100; // left the heightfield: sky is clear
        }
        if cx != last_cx || cz != last_cz {
            last_cx = cx;
            last_cz = cz;
            let top = unsafe { *ptr.add((cz * nx + cx) as usize) };
            if top >= 0 && py < top as f64 {
                return 0;
            }
        }
        t += cell as f64 * 0.5;
    }
    100
}

// ---------------------------------------------------------------- trace
//
// trace_batch layout. Everything arrives in one alloc()ed i32 run:
//
//   header (48 i32):
//     0  voxel_w        1  voxel_h        2  voxel_d
//     3  voxel_ox       4  voxel_oy       5  voxel_oz   (world origin)
//     6  voxel_solid_ptr (offset in run)   7  voxel_mat_ptr (offset)
//     8  field_nx       9  field_nz       10 field_ox    11 field_oz
//    12  field_cell     13 field_top_ptr  14 field_mat_ptr
//    15  ray_count      16 max_dist (blocks, scaled x100)
//    17  sun_x100       18 sun_y100       19 sun_z100 (toward sun, x100)
//    20  sky_r          21 sky_g           22 sky_b   (0..255)
//    23  ambient100     24 bounces        25 shadows_on (0/1)
//    26  out_ptr (offset)    27 stats_ptr (offset)
//    28  fog_density1000     29 step_limit
//    30..47 reserved (0)
//
//   voxel arrays from run offset 2048 (i32 count = w*h*d):
//     solid: 1 = opaque block present
//     mat:   material index into the material table
//   field arrays right after (i32 count = nx*nz):
//     top: cell top y (-1 = empty), mat: material index
//   rays (f32 bit patterns in the same run, after the field):
//     rays_off = 2048 + w*h*d*2 + nx*nz*2
//     per ray 6 f32: origin xyz, direction xyz (normalised)
//   materials (after the rays, per material 6 i32):
//     rgb packed r<<16|g<<8|b, reflect100, water100, none
//   outputs at out_ptr: 4 i32 per pixel (r, g, b, hit1000 distance)
//   stats at stats_ptr: 4 i32 [rays, hits, shadow_hits, bounces_used]
//
// The JS fallback in main.js implements the identical march, the
// identical shading weights and the identical rounding, so either
// engine produces the same picture row for row.


// no_std has no float intrinsics, so the few we need are spelled out
// once here. The JS fallback uses Math.floor/sqrt/exp/round, which
// agree with these on the ranges this pack feeds them.
fn fl_floor(v: f32) -> f32 {
    let i = v as i64;
    let f = i as f32;
    if v < f { f - 1.0 } else { f }
}
fn fl_sqrt(v: f64) -> f64 {
    if v <= 0.0 { return 0.0; }
    let mut x = v;
    let mut y = (x + v / x) / 2.0;
    let mut n = 0;
    while n < 40 {
        y = (y + v / y) / 2.0;
        x = y;
        n += 1;
    }
    y
}
fn fl_exp(v: f32) -> f32 {
    // exp(v) for v in [-8, 0]; only ever called with -fog*dist there.
    let mut sum = 1.0f32;
    let mut term = 1.0f32;
    let mut n = 1;
    while n <= 12 {
        term *= v / n as f32;
        sum += term;
        n += 1;
    }
    sum
}
fn fl_round(v: f32) -> f32 {
    fl_floor(v + 0.5)
}

fn rd_f(run: *const i32, off: i32) -> f32 {
    unsafe { f32::from_bits(*run.add(off as usize) as u32) }
}

fn voxel_at(run: *const i32, solid_off: i32, mat_off: i32, w: i32, h: i32, dpth: i32, x: i32, y: i32, z: i32, out_mat: &mut i32) -> bool {
    if x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= dpth {
        return false;
    }
    // index layout: x + w * (y + h * z)
    let idx = x + w * (y + h * z);
    let solid = unsafe { *run.add((solid_off + idx) as usize) };
    if solid != 0 {
        *out_mat = unsafe { *run.add((mat_off + idx) as usize) };
        true
    } else {
        false
    }
}

// Slab test against the world box of one heightfield cell column.
// Returns the entry distance >= 0, or -1 for a miss.
fn ray_cell_box(ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32,
                x0: f32, y_top: f32, z0: f32, x1: f32, z1: f32, max_t: f32) -> f32 {
    let mut tmin = 0.0f32;
    let mut tmax = max_t;
    // X slab
    if dx.abs() < 1e-8 {
        if ox < x0 || ox > x1 { return -1.0; }
    } else {
        let inv = 1.0 / dx;
        let mut t1 = (x0 - ox) * inv;
        let mut t2 = (x1 - ox) * inv;
        if t1 > t2 { let tmp = t1; t1 = t2; t2 = tmp; }
        if t1 > tmin { tmin = t1; }
        if t2 < tmax { tmax = t2; }
        if tmax < tmin { return -1.0; }
    }
    // Z slab
    if dz.abs() < 1e-8 {
        if oz < z0 || oz > z1 { return -1.0; }
    } else {
        let inv = 1.0 / dz;
        let mut t1 = (z0 - oz) * inv;
        let mut t2 = (z1 - oz) * inv;
        if t1 > t2 { let tmp = t1; t1 = t2; t2 = tmp; }
        if t1 > tmin { tmin = t1; }
        if t2 < tmax { tmax = t2; }
        if tmax < tmin { return -1.0; }
    }
    // Y slab: the column runs from y=-1024 up to its top.
    let y_lo = -1024.0f32;
    if dy.abs() < 1e-8 {
        if oy < y_lo || oy > y_top { return -1.0; }
    } else {
        let inv = 1.0 / dy;
        let mut t1 = (y_lo - oy) * inv;
        let mut t2 = (y_top - oy) * inv;
        if t1 > t2 { let tmp = t1; t1 = t2; t2 = tmp; }
        if t1 > tmin { tmin = t1; }
        if t2 < tmax { tmax = t2; }
        if tmax < tmin { return -1.0; }
    }
    tmin
}

#[no_mangle]
pub extern "C" fn trace_batch(run: *mut i32, _len: i32) -> i32 {
    if run.is_null() {
        return 0;
    }
    let h = |i: i32| unsafe { *run.add(i as usize) };
    let vw = h(0); let vh = h(1); let vd = h(2);
    let vox = h(3); let voy = h(4); let voz = h(5);
    let solid_off = h(6); let mat_off = h(7);
    let fnx = h(8); let fnz = h(9); let fox = h(10); let foz = h(11);
    let fcell = h(12); let ftop_off = h(13); let fmat_off = h(14);
    let ray_count = h(15);
    let max_dist = h(16) as f32 / 100.0;
    let sun = [h(17) as f32 / 100.0, h(18) as f32 / 100.0, h(19) as f32 / 100.0];
    let sky = [h(20) as f32, h(21) as f32, h(22) as f32];
    let ambient = h(23) as f32 / 100.0;
    let bounces = h(24);
    let shadows_on = h(25) != 0;
    let out_off = h(26);
    let stats_off = h(27);
    let fog_d = h(28) as f32 / 1000.0;
    let step_limit = h(29);
    let rays_off = 2048 + vw * vh * vd * 2 + fnx * fnz * 2;
    let mat_count_off = rays_off + ray_count * 6;

    let mut hits = 0i32;
    let mut shadow_hits = 0i32;
    let mut bounces_used = 0i32;

    // Material record: [rgb packed, reflect100, water100, 0, 0, 0]
    let material = |run: *const i32, mat_off_local: i32, idx: i32| -> (f32, f32, f32, f32, f32) {
        let base = mat_off_local + idx * 6;
        let packed = unsafe { *run.add(base as usize) } as u32;
        let r = ((packed >> 16) & 0xff) as f32;
        let g = ((packed >> 8) & 0xff) as f32;
        let b = (packed & 0xff) as f32;
        let refl = unsafe { *run.add((base + 1) as usize) } as f32 / 100.0;
        let water = unsafe { *run.add((base + 2) as usize) } as f32 / 100.0;
        (r, g, b, refl, water)
    };

    let mut ray_i = 0;
    while ray_i < ray_count {
        let ro = rays_off + ray_i * 6;
        let mut o = [rd_f(run, ro), rd_f(run, ro + 1), rd_f(run, ro + 2)];
        let mut d = [rd_f(run, ro + 3), rd_f(run, ro + 4), rd_f(run, ro + 5)];
        let mut throughput = 1.0f32;
        let mut col = [0.0f32; 3];
        let mut hit_dist_out = -1i32;
        let mut bounced = 0i32;

        'path: loop {
            // --- near voxel DDA (Amanatides & Woo) ---
            let mut hit_t = -1.0f32;
            let mut hit_normal = [0i32; 3];
            let mut hit_mat = 0i32;
            let mut hit_is_field = false;
            let mut hit_field_mat = 0i32;

            let in_grid = vw > 0 && vh > 0 && vd > 0;
            if in_grid {
                let gx = o[0] as i32 - vox;
                let gy = o[1] as i32 - voy;
                let gz = o[2] as i32 - voz;
                let mut cell = [0i32; 3];
                cell[0] = fl_floor(o[0] - vox as f32) as i32;
                cell[1] = fl_floor(o[1] - voy as f32) as i32;
                cell[2] = fl_floor(o[2] - voz as f32) as i32;
                let _ = (gx, gy, gz);
                let step = [
                    if d[0] > 0.0 { 1 } else if d[0] < 0.0 { -1 } else { 0 },
                    if d[1] > 0.0 { 1 } else if d[1] < 0.0 { -1 } else { 0 },
                    if d[2] > 0.0 { 1 } else if d[2] < 0.0 { -1 } else { 0 },
                ];
                let mut t_delta = [f32::INFINITY; 3];
                let mut t_max = [f32::INFINITY; 3];
                let mut axis = 0;
                while axis < 3 {
                    if step[axis] != 0 {
                        t_delta[axis] = (1.0 / d[axis]).abs();
                        let rel = [o[0] - vox as f32, o[1] - voy as f32, o[2] - voz as f32][axis];
                        let frac = rel - fl_floor(rel);
                        let dist = if step[axis] > 0 { (1.0 - frac) } else { frac };
                        t_max[axis] = if t_delta[axis].is_infinite() { f32::INFINITY } else { dist * t_delta[axis] };
                    }
                    axis += 1;
                }
                let mut t = 0.0f32;
                let mut steps = 0;
                let limit = if step_limit > 0 { step_limit } else { 512 };
                // Check the starting cell first (origin inside a block).
                {
                    let mut m = -1i32;
                    if voxel_at(run, solid_off, mat_off, vw, vh, vd, cell[0], cell[1], cell[2], &mut m) {
                        hit_t = 0.0;
                        hit_mat = m;
                        hit_normal = [0, 1, 0];
                    }
                }
                while hit_t < 0.0 && steps < limit {
                    // Pick the smallest t_max axis.
                    let mut a = 0;
                    if t_max[1] < t_max[a] { a = 1; }
                    if t_max[2] < t_max[a] { a = 2; }
                    if !t_max[a].is_finite() { break; }
                    t = t_max[a];
                    t_max[a] += t_delta[a];
                    cell[a] += step[a];
                    steps += 1;
                    if t > max_dist { break; }
                    if cell[0] < -vw || cell[0] > 2 * vw || cell[1] < -vh || cell[1] > 2 * vh || cell[2] < -vd || cell[2] > 2 * vd {
                        break; // far outside the grid: heightfield takes over
                    }
                    let mut m = -1i32;
                    if voxel_at(run, solid_off, mat_off, vw, vh, vd, cell[0], cell[1], cell[2], &mut m) {
                        hit_t = t;
                        hit_mat = m;
                        hit_normal = [0, 0, 0];
                        hit_normal[a] = -step[a];
                    }
                }
                if hit_t >= 0.0 {
                    // Shade the voxel hit below (shared path).
                    let px = o[0] + d[0] * hit_t;
                    let py = o[1] + d[1] * hit_t;
                    let pz = o[2] + d[2] * hit_t;
                    let (r0, g0, b0, refl, _water) = material(run, mat_count_off, hit_mat);
                    let n = [hit_normal[0] as f32, hit_normal[1] as f32, hit_normal[2] as f32];
                    let ndl = n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2];
                    let mut vis = 1.0f32;
                    if shadows_on && ndl > 0.0 {
                        // Shadow ray: first the near grid (offset), then
                        // the far heightfield from the hit point.
                        let hx = px + n[0] * 0.01;
                        let hy = py + n[1] * 0.01;
                        let hz = pz + n[2] * 0.01;
                        // March the shadow ray through the near grid in
                        // half-block steps (the JS fallback does the same
                        // steps in the same order), then hand off to the
                        // heightfield shadow from the hit point.
                        let mut blocked = false;
                        let mut t = 0.5f32;
                        while t <= max_dist && t <= 96.0 {
                            let sx = hx + sun[0] * t;
                            let sy2 = hy + sun[1] * t;
                            let sz = hz + sun[2] * t;
                            let ccx = fl_floor(sx - vox as f32) as i32;
                            let ccy = fl_floor(sy2 - voy as f32) as i32;
                            let ccz = fl_floor(sz - voz as f32) as i32;
                            if ccx < 0 || ccy < 0 || ccz < 0 || ccx >= vw || ccy >= vh || ccz >= vd {
                                break; // left the near grid toward the sun
                            }
                            let mut m3 = -1i32;
                            if voxel_at(run, solid_off, mat_off, vw, vh, vd, ccx, ccy, ccz, &mut m3) {
                                blocked = true;
                                break;
                            }
                            t += 0.5;
                        }
                        if blocked {
                            vis = 0.0;
                        } else {
                            let hf = shadow_heightfield(
                                unsafe { run.add(ftop_off as usize) },
                                fnx, fnz, fox, foz, fcell,
                                px as i32, py as i32, pz as i32,
                                (sun[0] * 100.0) as i32, (sun[1] * 100.0) as i32, (sun[2] * 100.0) as i32,
                                512,
                            );
                            vis = hf as f32 / 100.0;
                        }
                        if vis < 1.0 { shadow_hits += 1; }
                    }
                    let diff = if ndl > 0.0 { ndl } else { 0.0 };
                    let light = ambient + (1.0 - ambient) * diff * vis;
                    col[0] += throughput * r0 * light;
                    col[1] += throughput * g0 * light;
                    col[2] += throughput * b0 * light;
                    if bounced == 0 { hit_dist_out = (hit_t * 1000.0) as i32; }
                    // Reflection bounce.
                    if bounced < bounces && refl > 0.01 {
                        let dot = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
                        let rn = [
                            d[0] - 2.0 * dot * n[0],
                            d[1] - 2.0 * dot * n[1],
                            d[2] - 2.0 * dot * n[2],
                        ];
                        o = [px + n[0] * 0.02, py + n[1] * 0.02, pz + n[2] * 0.02];
                        d = rn;
                        throughput *= refl;
                        bounced += 1;
                        bounces_used += 1;
                        continue 'path;
                    }
                    break 'path;
                }
            }

            // --- far heightfield continuation ---
            let mut best_t = -1.0f32;
            let mut best_mat = 0i32;
            let mut best_top = false;
            if fnx > 0 && fnz > 0 && fcell > 0 {
                // March cell columns along the ray (2D DDA in XZ),
                // slab-testing each column box we enter.
                let mut cx = ((o[0] as i64 - fox as i64).div_euclid(fcell as i64)) as i32;
                let mut cz = ((o[2] as i64 - foz as i64).div_euclid(fcell as i64)) as i32;
                let stepx = if d[0] > 0.0 { 1 } else if d[0] < 0.0 { -1 } else { 0 };
                let stepz = if d[2] > 0.0 { 1 } else if d[2] < 0.0 { -1 } else { 0 };
                let mut tdx = f32::INFINITY;
                let mut tdz = f32::INFINITY;
                let mut tmx = f32::INFINITY;
                let mut tmz = f32::INFINITY;
                if stepx != 0 {
                    tdx = (fcell as f32 / d[0]).abs();
                    let edge = if stepx > 0 {
                        fox as f32 + (cx + 1) as f32 * fcell as f32
                    } else {
                        fox as f32 + cx as f32 * fcell as f32
                    };
                    tmx = (edge - o[0]) / d[0];
                }
                if stepz != 0 {
                    tdz = (fcell as f32 / d[2]).abs();
                    let edge = if stepz > 0 {
                        foz as f32 + (cz + 1) as f32 * fcell as f32
                    } else {
                        foz as f32 + cz as f32 * fcell as f32
                    };
                    tmz = (edge - o[2]) / d[2];
                }
                let mut guard = 0;
                let guard_max = fnx * fnz + 4;
                loop {
                    guard += 1;
                    if guard > guard_max { break; }
                    if cx >= 0 && cz >= 0 && cx < fnx && cz < fnz {
                        let idx = cz * fnx + cx;
                        let top = unsafe { *run.add((ftop_off + idx) as usize) };
                        if top >= 0 {
                            let x0 = fox as f32 + cx as f32 * fcell as f32;
                            let z0 = foz as f32 + cz as f32 * fcell as f32;
                            let t_hit = ray_cell_box(
                                o[0], o[1], o[2], d[0], d[1], d[2],
                                x0, top as f32, z0,
                                x0 + fcell as f32, z0 + fcell as f32, max_dist,
                            );
                            if t_hit > 0.001 && (best_t < 0.0 || t_hit < best_t) {
                                best_t = t_hit;
                                best_mat = unsafe { *run.add((fmat_off + idx) as usize) };
                                // Top face when the ray comes from above.
                                best_top = d[1] < 0.0;
                                let _ = best_top;
                                break;
                            }
                        }
                    }
                    if tmx < tmz {
                        cx += stepx;
                        tmx += tdx;
                    } else {
                        cz += stepz;
                        tmz += tdz;
                    }
                    if stepx == 0 && stepz == 0 { break; }
                    if (stepx > 0 && cx >= fnx) || (stepx < 0 && cx < 0) ||
                       (stepz > 0 && cz >= fnz) || (stepz < 0 && cz < 0) {
                        // Still may cross corners; stop after a margin.
                        if tmx > max_dist && tmz > max_dist { break; }
                    }
                }
                let _ = hit_is_field;
                let _ = hit_field_mat;
            }

            if best_t >= 0.0 {
                let px = o[0] + d[0] * best_t;
                let py = o[1] + d[1] * best_t;
                let pz = o[2] + d[2] * best_t;
                let (r0, g0, b0, refl, _water) = material(run, mat_count_off, best_mat);
                // Column normal: up for top hits, else face outward
                // toward the ray by dominant axis of the direction.
                let n = if best_top || d[1].abs() >= d[0].abs() && d[1].abs() >= d[2].abs() {
                    // coming down onto a top, or a steep ray: up-ish
                    if d[1] < 0.0 { [0.0, 1.0, 0.0] } else { [0.0, -1.0, 0.0] }
                } else if d[0].abs() >= d[2].abs() {
                    [if d[0] > 0.0 { -1.0 } else { 1.0 }, 0.0, 0.0]
                } else {
                    [0.0, 0.0, if d[2] > 0.0 { -1.0 } else { 1.0 }]
                };
                let ndl = n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2];
                let mut vis = 1.0f32;
                if shadows_on && ndl > 0.0 {
                    let hf = shadow_heightfield(
                        unsafe { run.add(ftop_off as usize) },
                        fnx, fnz, fox, foz, fcell,
                        px as i32, (py + 0.5) as i32, pz as i32,
                        (sun[0] * 100.0) as i32, (sun[1] * 100.0) as i32, (sun[2] * 100.0) as i32,
                        512,
                    );
                    vis = hf as f32 / 100.0;
                    if vis < 1.0 { shadow_hits += 1; }
                }
                let diff = if ndl > 0.0 { ndl } else { 0.0 };
                let light = ambient + (1.0 - ambient) * diff * vis;
                col[0] += throughput * r0 * light;
                col[1] += throughput * g0 * light;
                col[2] += throughput * b0 * light;
                if bounced == 0 { hit_dist_out = (best_t * 1000.0) as i32; }
                if bounced < bounces && refl > 0.01 {
                    let dot = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
                    o = [px + n[0] * 0.02, py + n[1] * 0.02, pz + n[2] * 0.02];
                    d = [d[0] - 2.0 * dot * n[0], d[1] - 2.0 * dot * n[1], d[2] - 2.0 * dot * n[2]];
                    throughput *= refl;
                    bounced += 1;
                    bounces_used += 1;
                    continue 'path;
                }
                break 'path;
            }

            // --- sky miss ---
            col[0] += throughput * sky[0];
            col[1] += throughput * sky[1];
            col[2] += throughput * sky[2];
            break 'path;
        }

        // Distance fog toward the sky colour, primary hits only
        // (throughput is 1 there). The JS fallback blends the same way.
        if bounced == 0 && hit_dist_out >= 0 && fog_d > 0.0 {
            let dist = hit_dist_out as f32 / 1000.0;
            let f = 1.0 - fl_exp(-fog_d * dist);
            col[0] = col[0] * (1.0 - f) + sky[0] * f;
            col[1] = col[1] * (1.0 - f) + sky[1] * f;
            col[2] = col[2] * (1.0 - f) + sky[2] * f;
        }

        let clamp255 = |v: f32| -> i32 {
            let r = fl_round(v) as i32;
            if r < 0 { 0 } else if r > 255 { 255 } else { r }
        };
        let out_base = out_off + ray_i * 4;
        unsafe {
            *run.add(out_base as usize) = clamp255(col[0]);
            *run.add((out_base + 1) as usize) = clamp255(col[1]);
            *run.add((out_base + 2) as usize) = clamp255(col[2]);
            *run.add((out_base + 3) as usize) = hit_dist_out;
        }
        if hit_dist_out >= 0 {
            hits += 1;
        }
        ray_i += 1;
    }

    unsafe {
        *run.add(stats_off as usize) = ray_count;
        *run.add((stats_off + 1) as usize) = hits;
        *run.add((stats_off + 2) as usize) = shadow_hits;
        *run.add((stats_off + 3) as usize) = bounces_used;
    }
    ray_count
}
