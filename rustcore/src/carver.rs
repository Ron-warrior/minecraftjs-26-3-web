// carver.rs — 26.3 cave/canyon carver in Rust (carver26_*).
//
// Standalone port of our own JS carver (app/js/local/vanilla26/carver263.js)
// and of the carver part of the terrain stage (terrain.rs). It reads the same
// compiled terrain table file (app/data/mc263-terrain.bin) that the terrain
// bridge uploads: the carver record block holds the three overworld carvers in
// the fixed order cave, cave_extra_underground, canyon, and the sine table is
// the exact float32 table of JS Math.sin(i / 10430.378350470453).
//
// The carver runs on java.util.Random (LegacyRandomSource), not Xoroshiro. It
// returns the same carving mask as carveChunk263: a byte per block position
// (1 = carved), indexed lx + lz*16 + (y - minY)*256 for a 16 x height x 16
// chunk. Mask application (aquifer + surface rule) stays in the caller for
// now, exactly like the JS carveChunk263 / applyCarvingMask263 split.
//
// Exports:
//   carver26_version() -> i32
//   carver26_setup(bin, bin_len, sint, min_y, height) -> i32
//   carver26_chunk(seed_lo, seed_hi, cx, cz) -> i32   (returns carved cell count)
//   carver26_mask_ptr() -> i32
//   carver26_mask_size() -> i32
//
// Everything is caller-supplied linear memory: no allocator, no std heap.
#![allow(static_mut_refs)]
#![allow(clippy::too_many_arguments)]

#[inline(always)]
unsafe fn ld_i32(p: usize) -> i32 {
    core::ptr::read_unaligned(p as *const i32)
}
#[inline(always)]
unsafe fn ld_f32(p: usize) -> f32 {
    core::ptr::read_unaligned(p as *const f32)
}
#[inline(always)]
unsafe fn ld_u8(p: usize) -> u8 {
    *((p) as *const u8)
}
#[inline(always)]
fn at(base: usize, off: usize) -> usize {
    base.wrapping_add(off)
}
#[inline(always)]
fn as_ptr(p: i32) -> usize {
    (p as u32) as usize
}

// ---------------------------------------------------------------------------
// java.util.Random (LegacyRandomSource) exactly as carver263.js drives it
// ---------------------------------------------------------------------------

struct JRand {
    s: u64,
}

impl JRand {
    fn new(seed: u64) -> JRand {
        let mut r = JRand { s: 0 };
        r.set_seed(seed);
        r
    }
    #[inline(always)]
    fn set_seed(&mut self, seed: u64) {
        self.s = (seed ^ 0x5DEECE66D) & 0xFFFF_FFFF_FFFF;
    }
    #[inline(always)]
    fn next(&mut self, bits: u32) -> i32 {
        self.s = self.s.wrapping_mul(0x5DEECE66D).wrapping_add(0xB) & 0xFFFF_FFFF_FFFF;
        let v = (self.s >> (48 - bits)) as u32;
        if bits == 32 {
            v as i32
        } else {
            (v & ((1u32 << bits) - 1)) as i32
        }
    }
    #[inline(always)]
    fn next_int(&mut self, bound: i32) -> i32 {
        if bound & -bound == bound {
            let log2 = 31 - (bound as u32).leading_zeros();
            return ((self.next(31) as u32) >> (31 - log2)) as i32;
        }
        // JS: `bits - val + (bound - 1) < 0` never holds with doubles, so the
        // first draw is always accepted there. Match the JS stream, not Java.
        let bits = self.next(31);
        bits % bound
    }
    #[inline(always)]
    fn next_float(&mut self) -> f64 {
        (self.next(24) as f64) / 16777216.0
    }
    #[inline(always)]
    fn next_long(&mut self) -> u64 {
        let a = self.next(32) as i64;
        let b = self.next(32) as i64;
        (a << 32).wrapping_add(b) as u64
    }
}

struct CarverRng {
    r: JRand,
}
impl CarverRng {
    fn new(seed: u64) -> CarverRng {
        CarverRng { r: JRand::new(seed) }
    }
    fn set_large_feature_seed(&mut self, seed: i64, cx: i32, cz: i32) {
        self.r.set_seed(seed as u64);
        let a = self.r.next_long();
        let b = self.r.next_long();
        let s = (cx as i64).wrapping_mul(a as i64)
            ^ (cz as i64).wrapping_mul(b as i64)
            ^ seed;
        self.r.set_seed(s as u64);
    }
}

// ---------------------------------------------------------------------------
// setup state
// ---------------------------------------------------------------------------

static mut CARV: usize = 0;
static mut SINT: usize = 0;
static mut MIN_Y: i32 = 0;
static mut HEIGHT: i32 = 0;

const MAX_H: usize = 512;
const MASK_MAX: usize = 16 * MAX_H * 16;
static mut MASK: [u8; MASK_MAX] = [0; MASK_MAX];
static mut ORDER: [i32; MASK_MAX] = [0; MASK_MAX];
static mut ORDER_N: i32 = 0;
static mut WIDTHS: [f32; 512] = [0.0; 512];

const SIN_SCALE: f64 = 10430.378350470453;

#[inline(always)]
unsafe fn m_sin(v: f32) -> f32 {
    let t = (v as f64 * SIN_SCALE).trunc() as i32;
    let idx = ((t as u32) & 65535) as usize;
    ld_f32(at(SINT, idx * 4))
}
#[inline(always)]
unsafe fn m_cos(v: f32) -> f32 {
    let t = ((v as f64 * SIN_SCALE) + 16384.0).trunc() as i32;
    let idx = ((t as u32) & 65535) as usize;
    ld_f32(at(SINT, idx * 4))
}

// Float provider slots: kind 0 const, 1 uniform(min,max), 2 trapezoid(min,max,plateau).
unsafe fn sample_float(rng: &mut CarverRng, p: usize) -> f32 {
    let kind = ld_i32(p);
    let a = ld_f32(at(p, 4));
    let b = ld_f32(at(p, 8));
    let c = ld_f32(at(p, 12));
    match kind {
        0 => a,
        1 => {
            let v = rng.r.next_float() as f32;
            a + v * (b - a)
        }
        2 => {
            let range = b - a;
            let half = (range - c) / 2.0;
            let rest = range - half;
            let v1 = rng.r.next_float() as f32;
            let v2 = rng.r.next_float() as f32;
            (a + v1 * rest) + v2 * half
        }
        _ => a,
    }
}

unsafe fn sample_count(rng: &mut CarverRng, p: usize) -> i32 {
    let kind = ld_i32(p);
    let min = ld_i32(at(p, 4));
    let max = ld_i32(at(p, 8));
    match kind {
        2 => {
            let n = max - min + 1;
            let a = rng.r.next_int(n) + 1;
            let b = rng.r.next_int(a) + 1;
            min + rng.r.next_int(b)
        }
        0 => min,
        _ => min + rng.r.next_int(max - min + 1),
    }
}

/// Carver anchor: below_top is inclusive of the top block (carver263.js).
unsafe fn carver_anchor(mode: i32, v: i32) -> i32 {
    match mode {
        0 => v,
        1 => MIN_Y + v,
        _ => MIN_Y + HEIGHT - 1 - v,
    }
}

unsafe fn sample_height(rng: &mut CarverRng, p: usize) -> i32 {
    let kind = ld_i32(p);
    if kind == 0 {
        return carver_anchor(ld_i32(at(p, 4)), ld_i32(at(p, 8)));
    }
    let min = carver_anchor(ld_i32(at(p, 4)), ld_i32(at(p, 8)));
    let max = carver_anchor(ld_i32(at(p, 12)), ld_i32(at(p, 16)));
    if min > max {
        return min;
    }
    min + rng.r.next_int(max - min + 1)
}

unsafe fn mask_carve(lx: i32, wy: i32, lz: i32) {
    if wy < MIN_Y + 1 || wy > MIN_Y + HEIGHT - 1 - 7 {
        return;
    }
    let iy = wy - MIN_Y;
    let idx = (lx + lz * 16 + iy * 256) as usize;
    if MASK[idx] != 0 {
        return;
    }
    MASK[idx] = 1;
    if ORDER_N < MASK_MAX as i32 {
        ORDER[ORDER_N as usize] = lx | (lz << 4) | (iy << 8);
        ORDER_N += 1;
    }
}

fn can_reach(cx: i32, cz: i32, x: f64, z: f64, start_step: i32, end_step: i32, radius: f64) -> bool {
    let dx = x - (cx * 16 + 8) as f64;
    let dz = z - (cz * 16 + 8) as f64;
    let d = (end_step - start_step) as f64;
    let r = radius + 2.0 + 16.0;
    dx * dx + dz * dz - d * d <= r * r
}

#[inline(always)]
fn should_skip(dx: f64, dy: f64, dz: f64, floor: f64) -> bool {
    dy <= floor || dx * dx + dy * dy + dz * dz >= 1.0
}

/// Generic ellipsoid carver. `mode`: 0 = cave shape, 1 = canyon shape (uses
/// the per-chunk canyon widths).
unsafe fn carve_ellipsoid(
    cx: i32,
    cz: i32,
    x: f64,
    y: f64,
    z: f64,
    rx: f64,
    ry: f64,
    floor: f64,
    pxf: f64,
    pyf: f64,
    pzf: f64,
    horiz: f64,
    vert: f64,
    mode: i32,
) {
    let mid_x = cx * 16 + 8;
    let mid_z = cz * 16 + 8;
    let reach = 16.0 + rx * 2.0;
    if (x - mid_x as f64).abs() > reach || (z - mid_z as f64).abs() > reach {
        return;
    }
    let min_x = cx * 16;
    let min_z = cz * 16;
    let x0 = ((x - rx).floor() as i32 - min_x - 1).max(0);
    let x1 = ((x + rx).floor() as i32 - min_x).min(15);
    let y0 = ((y - ry).floor() as i32 - 1).max(MIN_Y + 1);
    let y1 = ((y + ry).floor() as i32 + 1).min(MIN_Y + HEIGHT - 1 - 7);
    let z0 = ((z - rx).floor() as i32 - min_z - 1).max(0);
    let z1 = ((z + rx).floor() as i32 - min_z).min(15);
    let mut lx = x0;
    while lx <= x1 {
        let wx = min_x as f64 + lx as f64 + 0.5;
        let dx = (wx - x) / rx;
        if dx * dx >= 1.0 {
            lx += 1;
            continue;
        }
        let mut lz = z0;
        while lz <= z1 {
            let wz = min_z as f64 + lz as f64 + 0.5;
            let dz = (wz - z) / rx;
            if dx * dx + dz * dz >= 1.0 {
                lz += 1;
                continue;
            }
            let mut wy = y1;
            while wy > y0 {
                let dy = (wy as f64 - 0.5 - y) / ry;
                let skip = if mode == 0 {
                    should_skip(dx, dy, dz, floor)
                } else {
                    let nx = (wx - pxf) / horiz;
                    let ny = (wy as f64 - 0.5 - pyf) / vert;
                    let nz = (wz - pzf) / horiz;
                    let idx = wy - MIN_Y - 1;
                    let w = if idx >= 0 && idx < HEIGHT {
                        WIDTHS[idx as usize] as f64
                    } else {
                        0.0
                    };
                    (nx * nx + nz * nz) * w + ny * ny / 6.0 >= 1.0
                };
                if !skip {
                    mask_carve(lx, wy, lz);
                }
                wy -= 1;
            }
            lz += 1;
        }
        lx += 1;
    }
}

const PI_F: f32 = 3.1415927;

unsafe fn create_room(
    cx: i32,
    cz: i32,
    x: f64,
    y: f64,
    z: f64,
    radius: f32,
    vertical: f32,
    floor: f32,
) {
    let ry = 1.5f32 + radius;
    let ry2 = ry as f64 * vertical as f64;
    carve_ellipsoid(cx, cz, x + 1.0, y, z, ry as f64, ry2, floor as f64, 0.0, 0.0, 0.0, 0.0, 0.0, 0);
}

#[allow(clippy::too_many_arguments)]
unsafe fn create_tunnel(
    cx: i32,
    cz: i32,
    seed: u64,
    start_x: f64,
    start_y: f64,
    start_z: f64,
    horiz: f32,
    vert: f32,
    thickness: f32,
    yaw_in: f32,
    pitch_in: f32,
    start_step: i32,
    end_step: i32,
    y_scale: f32,
    floor: f32,
) {
    let mut rng = CarverRng::new(seed);
    let mid = rng.r.next_int(end_step / 2) + end_step / 4;
    let room = rng.r.next_int(6) == 0;
    let mut drift_h: f32 = 0.0;
    let mut drift_v: f32 = 0.0;
    let mut x = start_x;
    let mut y = start_y;
    let mut z = start_z;
    let mut yaw = yaw_in;
    let mut pitch = pitch_in;
    let mut step = start_step;
    while step < end_step {
        let arg = ((step as f32) * PI_F) / end_step as f32;
        let base = 1.5f64 + (m_sin(arg) as f64) * thickness as f64;
        let ry = base * y_scale as f64;
        let cp = m_cos(pitch);
        x += (m_cos(yaw) as f64) * (cp as f64);
        y += m_sin(pitch) as f64;
        z += (m_sin(yaw) as f64) * (cp as f64);
        let pf = if room { 0.92 } else { 0.7 };
        pitch = ((pitch as f64) * pf) as f32;
        let ph = ((drift_h as f64) * 0.1) as f32;
        pitch = (pitch as f64 + ph as f64) as f32;
        let yv = ((drift_v as f64) * 0.1) as f32;
        yaw = (yaw as f64 + yv as f64) as f32;
        drift_h = ((drift_h as f64) * 0.9) as f32;
        drift_v = ((drift_v as f64) * 0.75) as f32;
        let a = (rng.r.next_float() as f32) - (rng.r.next_float() as f32);
        let b = (rng.r.next_float() as f32) * 2.0;
        drift_h += a * b;
        let c = (rng.r.next_float() as f32) - (rng.r.next_float() as f32);
        let d = (rng.r.next_float() as f32) * 4.0;
        drift_v += c * d;
        if step == mid && thickness > 1.0 {
            let seed1 = rng.r.next_long();
            let s1 = (rng.r.next_float() as f32) * 0.5 + 0.5;
            create_tunnel(cx, cz, seed1, x, y, z, horiz, vert, s1,
                yaw - PI_F / 2.0, pitch / 3.0, step, end_step, 1.0, floor);
            let seed2 = rng.r.next_long();
            let s2 = (rng.r.next_float() as f32) * 0.5 + 0.5;
            create_tunnel(cx, cz, seed2, x, y, z, horiz, vert, s2,
                yaw + PI_F / 2.0, pitch / 3.0, step, end_step, 1.0, floor);
            return;
        }
        if rng.r.next_int(4) == 0 {
            step += 1;
            continue;
        }
        if !can_reach(cx, cz, x, z, step, end_step, thickness as f64) {
            return;
        }
        carve_ellipsoid(cx, cz, x, y, z, (base * horiz as f64), ry * vert as f64,
            floor as f64, 0.0, 0.0, 0.0, 0.0, 0.0, 0);
        step += 1;
    }
}

unsafe fn canyon_widths(cfg: usize, rng: &mut CarverRng, height: i32) {
    let smooth = ld_i32(at(cfg, 56 * 4));
    let mut w: f32 = 1.0;
    let mut i = 0;
    while i < height {
        if i == 0 || rng.r.next_int(smooth) == 0 {
            let a = rng.r.next_float() as f32;
            let b = rng.r.next_float() as f32;
            w = 1.0 + (a * b);
        }
        WIDTHS[i as usize] = w * w;
        i += 1;
    }
}

unsafe fn update_vertical_radius(rng: &mut CarverRng, cfg: usize, base: f64, end: i32, step: i32) -> f32 {
    let ratio = 0.5f32 - (step as f32 / end as f32);
    let taper = 1.0 - ratio.abs() * 2.0;
    let def = ld_f32(at(cfg, 57 * 4));
    let ctr = ld_f32(at(cfg, 58 * 4));
    let factor = def + ctr * taper;
    let r = rng.r.next_float() as f32;
    let w = 0.75f32 + r * 0.25f32;
    ((factor as f64) * base * (w as f64)) as f32
}

unsafe fn carve_cave(cfg: usize, start_x: i32, start_z: i32, out_x: i32, out_z: i32, rand: &mut CarverRng) {
    let count = sample_count(rand, at(cfg, 3 * 4));
    let mut i = 0;
    while i < count {
        let x = start_x * 16 + rand.r.next_int(16);
        let y = sample_height(rand, at(cfg, 6 * 4)) as f64;
        let z = start_z * 16 + rand.r.next_int(16);
        let horiz = sample_float(rand, at(cfg, 11 * 4));
        let vert = sample_float(rand, at(cfg, 15 * 4));
        let start_vert = sample_float(rand, at(cfg, 19 * 4));
        let floor = sample_float(rand, at(cfg, 23 * 4));
        let mut branches = 1;
        if rand.r.next_int(4) == 0 {
            let room_vert = sample_float(rand, at(cfg, 27 * 4));
            let room_radius = (1.0 + rand.r.next_float() * 6.0) as f32;
            create_room(out_x, out_z, x as f64, y, z as f64, room_radius, room_vert, floor);
            branches += rand.r.next_int(4);
        }
        let mut b = 0;
        while b < branches {
            let yaw = (rand.r.next_float() as f32) * 6.2831855;
            let pitch = ((rand.r.next_float() as f32) - 0.5) / 4.0;
            let mut thickness = sample_float(rand, at(cfg, 31 * 4));
            if ld_i32(at(cfg, 35 * 4)) != 0 && rand.r.next_int(10) == 0 {
                let r1 = rand.r.next_float() as f32;
                let r2 = rand.r.next_float() as f32;
                thickness = thickness * (1.0 + (r1 * r2) * 3.0);
            }
            let max_distance = 112;
            let end = max_distance - rand.r.next_int(max_distance / 4);
            let seed = rand.r.next_long();
            create_tunnel(out_x, out_z, seed, x as f64, y, z as f64, horiz, vert,
                thickness, yaw, pitch, 0, end, start_vert, floor);
            b += 1;
        }
        i += 1;
    }
}

unsafe fn carve_canyon(cfg: usize, start_x: i32, start_z: i32, out_x: i32, out_z: i32, rand: &mut CarverRng) {
    let max_distance = 112.0f64;
    let x = start_x * 16 + rand.r.next_int(16);
    let y = sample_height(rand, at(cfg, 6 * 4));
    let z = start_z * 16 + rand.r.next_int(16);
    let yaw = (rand.r.next_float() as f32) * 6.2831855;
    let pitch = sample_float(rand, at(cfg, 48 * 4));
    let y_scale = sample_float(rand, at(cfg, 52 * 4));
    let thickness = sample_float(rand, at(cfg, 44 * 4));
    let distance_factor = sample_float(rand, at(cfg, 36 * 4));
    let end = (((max_distance * distance_factor as f64) as f32).trunc()) as i32;
    let seed = rand.r.next_long();
    let mut rng = CarverRng::new(seed);
    canyon_widths(cfg, &mut rng, HEIGHT);
    let mut drift_h: f32 = 0.0;
    let mut drift_v: f32 = 0.0;
    let mut px = x as f64;
    let mut py = y as f64;
    let mut pz = z as f64;
    let mut pp = pitch;
    let mut pyaw = yaw;
    let mut step = 0;
    while step < end {
        let arg = ((step as f32) * PI_F) / end as f32;
        let base0 = 1.5f64 + (m_sin(arg) as f64) * thickness as f64;
        let vert0 = base0 * y_scale as f64;
        let horiz = base0 * (sample_float(&mut rng, at(cfg, 40 * 4)) as f64);
        let vert = update_vertical_radius(&mut rng, cfg, vert0, end, step) as f64;
        let cp = m_cos(pp);
        px += (m_cos(pyaw) as f64) * (cp as f64);
        py += m_sin(pp) as f64;
        pz += (m_sin(pyaw) as f64) * (cp as f64);
        pp = ((pp as f64) * 0.7) as f32;
        let pv = ((drift_v as f64) * 0.05) as f32;
        pp = (pp as f64 + pv as f64) as f32;
        let hh = ((drift_h as f64) * 0.05) as f32;
        pyaw = (pyaw as f64 + hh as f64) as f32;
        drift_v = ((drift_v as f64) * 0.8) as f32;
        drift_h = ((drift_h as f64) * 0.5) as f32;
        let a = (rng.r.next_float() as f32) - (rng.r.next_float() as f32);
        let b = (rng.r.next_float() as f32) * 2.0;
        drift_v += a * b;
        let c = (rng.r.next_float() as f32) - (rng.r.next_float() as f32);
        let d = (rng.r.next_float() as f32) * 4.0;
        drift_h += c * d;
        if rng.r.next_int(4) == 0 {
            step += 1;
            continue;
        }
        if !can_reach(out_x, out_z, px, pz, step, end, thickness as f64) {
            return;
        }
        carve_ellipsoid(out_x, out_z, px, py, pz, horiz, vert, -1.0,
            px, py, pz, horiz, vert, 1);
        step += 1;
    }
}

unsafe fn carve_chunk(seed: i64, cx: i32, cz: i32) {
    ORDER_N = 0;
    let nblocks = (16 * HEIGHT * 16) as usize;
    let limit = if nblocks < MASK_MAX { nblocks } else { MASK_MAX };
    let mut mi = 0;
    while mi < limit {
        MASK[mi] = 0;
        mi += 1;
    }
    let mut ox = -8;
    while ox <= 8 {
        let mut oz = -8;
        while oz <= 8 {
            let sx = cx + ox;
            let sz = cz + oz;
            let mut ci = 0;
            while ci < 3 {
                let cfg = at(CARV, (ci as usize) * 64 * 4);
                if ld_i32(cfg) == 0 {
                    ci += 1;
                    continue;
                }
                let mut rand = CarverRng::new(0);
                rand.set_large_feature_seed(seed.wrapping_add(ci as i64), sx, sz);
                let prob = core::ptr::read_unaligned(at(cfg, 59 * 4) as *const f64);
                if rand.r.next_float() > prob {
                    ci += 1;
                    continue;
                }
                if ld_i32(at(cfg, 4)) == 1 {
                    carve_canyon(cfg, sx, sz, cx, cz, &mut rand);
                } else {
                    carve_cave(cfg, sx, sz, cx, cz, &mut rand);
                }
                ci += 1;
            }
            oz += 1;
        }
        ox += 1;
    }
}

// ---------------------------------------------------------------------------
// exports
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn carver26_version() -> i32 {
    1
}

/// Install the compiled terrain table file, the carver sine table and the
/// world window. Returns 0 on success, negative on a bad table.
#[no_mangle]
pub extern "C" fn carver26_setup(bin: i32, bin_len: i32, sint: i32, min_y: i32, height: i32) -> i32 {
    unsafe {
        let p = as_ptr(bin);
        let len = bin_len as usize;
        if len < 44 {
            return -1;
        }
        if ld_u8(p) != b'T' || ld_u8(p + 1) != b'2' || ld_u8(p + 2) != b'6' || ld_u8(p + 3) != b'3' {
            return -2;
        }
        let version = ld_i32(p + 4);
        if version != 1 {
            return -3;
        }
        let nscalars = ld_i32(p + 8);
        let sp = p + 12;
        let mut q = sp + (nscalars as usize) * 4;
        if q > p + len {
            return -4;
        }
        // material records
        let nrec = ld_i32(q);
        q += 4 + (nrec as usize) * 16 * 4;
        if q > p + len {
            return -4;
        }
        // pool
        let npool = ld_i32(q);
        q += 4 + (npool as usize) * 4;
        if q > p + len {
            return -4;
        }
        // random names
        let nnames = ld_i32(q);
        q += 4;
        let mut k = 0;
        while k < nnames {
            if q + 4 > p + len {
                return -4;
            }
            let l = ld_i32(q) as usize;
            q += 4 + l;
            if q > p + len {
                return -4;
            }
            k += 1;
        }
        // biome ids
        let nbiomes = ld_i32(q);
        q += 4 + (nbiomes as usize) * 4;
        if q > p + len {
            return -4;
        }
        // carvers
        let ncarv = ld_i32(q);
        q += 4;
        CARV = q;
        q += (ncarv as usize) * 64 * 4;
        if q > p + len || ncarv < 3 {
            return -5;
        }
        SINT = as_ptr(sint);
        MIN_Y = min_y;
        HEIGHT = height;
        if height <= 0 || height as usize > MAX_H {
            return -6;
        }
    }
    0
}

/// Run every start chunk around (cx,cz) and fill the carving mask.
/// Returns the number of carved block cells (>= 0).
#[no_mangle]
pub extern "C" fn carver26_chunk(seed_lo: i32, seed_hi: i32, cx: i32, cz: i32) -> i32 {
    unsafe {
        if CARV == 0 || SINT == 0 {
            return -1;
        }
        let seed = (((seed_hi as u32 as u64) << 32) | (seed_lo as u32 as u64)) as i64;
        carve_chunk(seed, cx, cz);
        ORDER_N
    }
}

/// Pointer to the internal mask: one u8 per block position, 1 = carved.
#[no_mangle]
pub extern "C" fn carver26_mask_ptr() -> i32 {
    unsafe { MASK.as_ptr() as i32 }
}

/// Mask length in bytes for the current window: 16 * height * 16.
#[no_mangle]
pub extern "C" fn carver26_mask_size() -> i32 {
    unsafe { 16 * HEIGHT * 16 }
}
