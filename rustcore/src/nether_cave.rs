// nether_cave.rs — 26.3 `minecraft:nether_cave` carver in Rust.
//
// The nether has one carver: every nether biome lists
// `"carvers": "minecraft:nether_cave"` (a single entry, so its carver index is
// 0 and the large-feature seed is `worldSeed + 0`). The datapack entry
// tests/fixtures/263-data/data/minecraft/worldgen/carver/nether_cave.json has
// type `minecraft:cave`, so it runs the same cave-carver algorithm as the
// overworld `minecraft:cave` carver, with this configuration:
//
//   probability                       0.2
//   count (very_biased_to_bottom)     0 .. 9 inclusive
//   floor_level                       -0.7
//   horizontal_radius_multiplier      1.0
//   vertical_radius_multiplier        1.0
//   start_vertical_radius_multiplier  5.0
//   room_vertical_radius_multiplier   0.5
//   thickness (trapezoid)             min 0.0, max 6.0, plateau 2.0
//   y (uniform)                       absolute 0 .. below_top 1  (= 0 .. 126)
//   weird_thickness_bias              absent (false)
//
// Noise settings nether.json: min_y 0, height 128. The Nether dimension_type
// is height 256 / logical_height 128, so this stage (like nether.rs) covers the
// full used height y = 0..127. Anchors use the inclusive `below_top` rule from
// carver263.js: min_y + height - 1 - below_top, so the upper y anchor is
// 0 + 128 - 1 - 1 = 126.
//
// The algorithm is a deterministic line-for-line port of the cave path in
// rustcore/src/carver.rs (which was diffed against the JS 26.3 cave carver):
// LegacyRandomSource (JavaRandom), 17x17 start-chunk neighbourhood, large
// feature seeding, very_biased_to_bottom counts, trapezoid thickness,
// ellipsoid rooms and tunnels, and the same mask bounds
// [min_y + 1, min_y + height - 1 - 7].
//
// Unlike carver.rs, this module has no setup export that receives the sine
// table; the ABI is fixed by lib.rs, so it lazily computes the same 65536
// entry float32 table (sin(i / 10430.378350470453)) on first use.
//
// Carving mask: one u8 per block position, index lx + lz*16 + (y-min_y)*256,
// 1 = carved, 0 = untouched. The caller (nether.rs) turns carved cells into
// the nether default fluid: lava below sea level (y < 32), air above.
//
// Exports:
//   nether_cave26_version() -> i32
//   nether_cave26_chunk(seed_lo, seed_hi, cx, cz, min_y, height, out_mask)
//       -> carved cell count (>= 0), negative on error.
//   pub(crate) carve_mask(...) -> carved cell count (used by nether.rs).
#![allow(static_mut_refs)]
#![allow(clippy::too_many_arguments)]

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
        // JS nextInt always accepts the first draw (double arithmetic), so
        // this matches the JS stream, not Java's rejection loop. Same as
        // carver.rs.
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
// 26.3 carver constants (carver/nether_cave.json)
// ---------------------------------------------------------------------------

const PROBABILITY: f64 = 0.2;
const COUNT_MIN: i32 = 0;
const COUNT_MAX: i32 = 9;
const FLOOR_LEVEL: f32 = -0.7;
const HORIZONTAL_RADIUS_MULTIPLIER: f32 = 1.0;
const VERTICAL_RADIUS_MULTIPLIER: f32 = 1.0;
const START_VERTICAL_RADIUS_MULTIPLIER: f32 = 5.0;
const ROOM_VERTICAL_RADIUS_MULTIPLIER: f32 = 0.5;
const THICKNESS_MIN: f32 = 0.0;
const THICKNESS_MAX: f32 = 6.0;
const THICKNESS_PLATEAU: f32 = 2.0;
const Y_MIN_ABOVE_BOTTOM: i32 = 0;
const Y_MAX_BELOW_TOP: i32 = 1;
const CARVER_INDEX: i64 = 0; // only carver in the nether registry list
const MAX_H: usize = 512;
const MASK_MAX: usize = 16 * MAX_H * 16;

static mut MIN_Y: i32 = 0;
static mut HEIGHT: i32 = 0;
static mut MASK: [u8; MASK_MAX] = [0; MASK_MAX];
static mut ORDER_N: i32 = 0;

// Float32 sine table matching carver263.js: SIN[i] = fround(sin(i/SIN_SCALE)).
const SIN_SCALE: f64 = 10430.378350470453;
static mut SIN_TABLE: [f32; 65536] = [0.0; 65536];
static mut SIN_READY: bool = false;

unsafe fn ensure_sin() {
    if !SIN_READY {
        let mut i = 0usize;
        while i < 65536 {
            SIN_TABLE[i] = ((i as f64) / SIN_SCALE).sin() as f32;
            i += 1;
        }
        SIN_READY = true;
    }
}

#[inline(always)]
unsafe fn m_sin(v: f32) -> f32 {
    let t = (v as f64 * SIN_SCALE).trunc() as i32;
    let idx = ((t as u32) & 65535) as usize;
    SIN_TABLE[idx]
}
#[inline(always)]
unsafe fn m_cos(v: f32) -> f32 {
    let t = ((v as f64 * SIN_SCALE) + 16384.0).trunc() as i32;
    let idx = ((t as u32) & 65535) as usize;
    SIN_TABLE[idx]
}

#[inline(always)]
fn carver_anchor_below_top(v: i32) -> i32 {
    // carver263.js resolveAnchor: min_y + height - 1 - below_top.
    unsafe { MIN_Y + HEIGHT - 1 - v }
}

/// sampleCount for minecraft:very_biased_to_bottom (min 0, max 9):
/// min + nextInt(nextInt(nextInt(n) + 1) + 1), n = max - min + 1 = 10.
#[inline(always)]
fn sample_very_biased_to_bottom(rng: &mut CarverRng) -> i32 {
    let n = COUNT_MAX - COUNT_MIN + 1;
    let a = rng.r.next_int(n) + 1;
    let b = rng.r.next_int(a) + 1;
    COUNT_MIN + rng.r.next_int(b)
}

/// sampleHeight for uniform absolute 0 .. below_top 1.
#[inline(always)]
unsafe fn sample_y(rng: &mut CarverRng) -> i32 {
    let min = MIN_Y + Y_MIN_ABOVE_BOTTOM;
    let max = carver_anchor_below_top(Y_MAX_BELOW_TOP);
    if min > max {
        return min;
    }
    min + rng.r.next_int(max - min + 1)
}

/// sampleFloat for the trapezoid thickness provider (min 0, max 6, plateau 2).
/// Exact f32 arithmetic/order as carver263.js sampleFloat and carver.rs.
#[inline(always)]
fn sample_thickness(rng: &mut CarverRng) -> f32 {
    let range = THICKNESS_MAX - THICKNESS_MIN;
    let half = (range - THICKNESS_PLATEAU) / 2.0;
    let rest = range - half;
    let v1 = rng.r.next_float() as f32;
    let v2 = rng.r.next_float() as f32;
    (THICKNESS_MIN + v1 * rest) + v2 * half
}

// ---------------------------------------------------------------------------
// mask + carver algorithm (same as the cave path in carver.rs)
// ---------------------------------------------------------------------------

unsafe fn mask_carve(lx: i32, wy: i32, lz: i32) {
    if wy < MIN_Y + 1 || wy > MIN_Y + HEIGHT - 1 - 7 {
        return;
    }
    let iy = wy - MIN_Y;
    let idx = lx + lz * 16 + iy * 256;
    if idx < 0 || idx as usize >= MASK_MAX {
        return;
    }
    if MASK[idx as usize] != 0 {
        return;
    }
    MASK[idx as usize] = 1;
    ORDER_N += 1;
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

/// Cave ellipsoid carver. Same bounds and skip test as carver.rs mode 0.
unsafe fn carve_ellipsoid(
    cx: i32,
    cz: i32,
    x: f64,
    y: f64,
    z: f64,
    rx: f64,
    ry: f64,
    floor: f64,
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
                if !should_skip(dx, dy, dz, floor) {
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
    carve_ellipsoid(cx, cz, x + 1.0, y, z, ry as f64, ry2, floor as f64);
}

unsafe fn create_tunnel(
    cx: i32,
    cz: i32,
    seed: u64,
    start_x: f64,
    start_y: f64,
    start_z: f64,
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
            create_tunnel(cx, cz, seed1, x, y, z, s1,
                yaw - PI_F / 2.0, pitch / 3.0, step, end_step, 1.0, floor);
            let seed2 = rng.r.next_long();
            let s2 = (rng.r.next_float() as f32) * 0.5 + 0.5;
            create_tunnel(cx, cz, seed2, x, y, z, s2,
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
        carve_ellipsoid(cx, cz, x, y, z,
            base * HORIZONTAL_RADIUS_MULTIPLIER as f64,
            ry * VERTICAL_RADIUS_MULTIPLIER as f64,
            floor as f64);
        step += 1;
    }
}

unsafe fn carve_cave(start_x: i32, start_z: i32, out_x: i32, out_z: i32, rand: &mut CarverRng) {
    let count = sample_very_biased_to_bottom(rand);
    let mut i = 0;
    while i < count {
        let x = start_x * 16 + rand.r.next_int(16);
        let y = sample_y(rand) as f64;
        let z = start_z * 16 + rand.r.next_int(16);
        // Constant providers: sampled in carver.rs order, no RNG consumed.
        let floor = FLOOR_LEVEL;
        let start_vert = START_VERTICAL_RADIUS_MULTIPLIER;
        let mut branches = 1;
        if rand.r.next_int(4) == 0 {
            let room_vert = ROOM_VERTICAL_RADIUS_MULTIPLIER;
            let room_radius = (1.0 + rand.r.next_float() * 6.0) as f32;
            create_room(out_x, out_z, x as f64, y, z as f64, room_radius, room_vert, floor);
            branches += rand.r.next_int(4);
        }
        let mut b = 0;
        while b < branches {
            let yaw = (rand.r.next_float() as f32) * 6.2831855;
            let pitch = ((rand.r.next_float() as f32) - 0.5) / 4.0;
            let thickness = sample_thickness(rand);
            // weird_thickness_bias is absent in nether_cave.json.
            let max_distance = 112;
            let end = max_distance - rand.r.next_int(max_distance / 4);
            let seed = rand.r.next_long();
            create_tunnel(out_x, out_z, seed, x as f64, y, z as f64, thickness,
                yaw, pitch, 0, end, start_vert, floor);
            b += 1;
        }
        i += 1;
    }
}

/// Run the single nether carver over the 17x17 start-chunk neighbourhood.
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
            let mut rand = CarverRng::new(0);
            rand.set_large_feature_seed(seed.wrapping_add(CARVER_INDEX), sx, sz);
            if rand.r.next_float() <= PROBABILITY {
                carve_cave(sx, sz, cx, cz, &mut rand);
            }
            oz += 1;
        }
        ox += 1;
    }
}

/// Fill the carving mask for one chunk. Returns the carved cell count, or a
/// negative value on a bad window/pointer.
pub(crate) unsafe fn carve_mask(
    seed_lo: i32,
    seed_hi: i32,
    cx: i32,
    cz: i32,
    min_y: i32,
    height: i32,
    out_mask: *mut u8,
) -> i32 {
    if out_mask.is_null() || height <= 0 || height as usize > MAX_H {
        return -1;
    }
    MIN_Y = min_y;
    HEIGHT = height;
    ensure_sin();
    let seed = (((seed_hi as u32 as u64) << 32) | (seed_lo as u32 as u64)) as i64;
    carve_chunk(seed, cx, cz);
    let n = (16 * height * 16) as usize;
    let mut i = 0usize;
    while i < n {
        *out_mask.add(i) = MASK[i];
        i += 1;
    }
    ORDER_N
}

// ---------------------------------------------------------------------------
// exports
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn nether_cave26_version() -> i32 {
    1
}

/// Write the carving mask for one chunk to `out_mask` (u8[16*height*16],
/// index lx + lz*16 + (y-min_y)*256). Returns carved cell count (>= 0),
/// negative on error.
#[no_mangle]
pub extern "C" fn nether_cave26_chunk(
    seed_lo: i32,
    seed_hi: i32,
    cx: i32,
    cz: i32,
    min_y: i32,
    height: i32,
    out_mask: i32,
) -> i32 {
    unsafe {
        if out_mask == 0 {
            return -2;
        }
        carve_mask(seed_lo, seed_hi, cx, cz, min_y, height, (out_mask as u32) as usize as *mut u8)
    }
}
