// aquifer.rs — 26.3 NoiseBasedAquifer in Rust (aquifer26_*).
//
// Standalone port of our own JS aquifer (app/js/local/vanilla26/aquifer263.js)
// and of the aquifer part of the terrain stage (terrain.rs). It reads the same
// compiled terrain table file (app/data/mc263-terrain.bin) that the terrain
// bridge uploads: the scalars give the air/water/lava state ids, the root list
// slots 8..13 give the six aquifer density nodes, and the seed table slot 2
// ('minecraft:aquifer') gives the positional random factory.
//
// The per-chunk grid, status/location caches, pressure blend and surface
// computation are line-for-line the same as the JS class. All noise samples
// go through the shared d263 op interpreter (the harness installs d263 tables
// with api.d263Setup before calling any aquifer26_* export).
//
// Exports:
//   aquifer26_version() -> i32
//   aquifer26_setup(bin, bin_len, roots, nroots, seeds, min_y, height, sea) -> i32
//   aquifer26_reset(cx, cz) -> i32
//   aquifer26_ready() -> i32
//   aquifer26_surface_level(x, z) -> i32
//   aquifer26_compute_substance(x, y, z, density: f32) -> i32   (-1 = solid)
//   aquifer26_fill(cx, cz, density_ptr, out_ptr) -> i32
//       density_ptr: f32[16 * height * 16] block density (lx + lz*16 + iy*256)
//       out_ptr:     i32[16 * height * 16] block state id, or -1 for solid
//
// Everything is caller-supplied linear memory: no allocator, no std heap.
#![allow(static_mut_refs)]

use crate::d263;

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
#[inline(always)]
fn fldiv(a: i32, b: i32) -> i32 {
    if a >= 0 {
        a / b
    } else {
        -((-a + b - 1) / b)
    }
}

// ---------------------------------------------------------------------------
// random helpers (xoroshiro128++, Mth.getSeed)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy)]
struct Xoro {
    lo: u64,
    hi: u64,
}

#[inline(always)]
fn rotl64(x: u64, k: u32) -> u64 {
    (x << k) | (x >> (64 - k))
}

impl Xoro {
    fn new(lo: u64, hi: u64) -> Xoro {
        if lo == 0 && hi == 0 {
            Xoro {
                lo: 0x9E3779B97F4A7C15,
                hi: 0x6A09E667F3BCC909,
            }
        } else {
            Xoro { lo, hi }
        }
    }
    #[inline(always)]
    fn next_long(&mut self) -> u64 {
        let s0 = self.lo;
        let mut s1 = self.hi;
        let result = rotl64(s0.wrapping_add(s1), 17).wrapping_add(s0);
        s1 ^= s0;
        self.lo = rotl64(s0, 49) ^ s1 ^ (s1 << 21);
        self.hi = rotl64(s1, 28);
        result
    }
    #[inline(always)]
    fn next_int(&mut self) -> i32 {
        (self.next_long() as u32) as i32
    }
    fn next_int_bound(&mut self, bound: i32) -> i32 {
        let b = bound as u64;
        let threshold = (1u64 << 32) % b;
        loop {
            let u = self.next_int() as u32 as u64;
            let m = u.wrapping_mul(b);
            let low = m & 0xFFFF_FFFF;
            if low >= threshold {
                return (m >> 32) as i32;
            }
        }
    }
    #[inline(always)]
    fn next_double(&mut self) -> f64 {
        (self.next_bits(53) as f64) * 1.1102230246251565e-16
    }
    #[inline(always)]
    fn next_float(&mut self) -> f64 {
        (self.next_bits(24) as f64) * 5.960464477539063e-8
    }
    #[inline(always)]
    fn next_bits(&mut self, bits: u32) -> u64 {
        self.next_long() >> (64 - bits)
    }
}

#[inline(always)]
fn mth_seed(x: i32, y: i32, z: i32) -> i64 {
    let l = ((x.wrapping_mul(3129871)) as i64) ^ ((z as i64).wrapping_mul(116129781)) ^ (y as i64);
    let square = l.wrapping_mul(l);
    square
        .wrapping_mul(42317861)
        .wrapping_add(l.wrapping_mul(11))
        .wrapping_shr(16)
}

// ---------------------------------------------------------------------------
// setup state (filled by aquifer26_setup)
// ---------------------------------------------------------------------------

static mut ROOTS: usize = 0;
static mut NROOTS: i32 = 0;
static mut SEEDS: usize = 0;
static mut MIN_Y: i32 = 0;
static mut HEIGHT: i32 = 0;
static mut SEA: i32 = 0;

// Scalars from the compiled terrain table.
static mut STONE: i32 = 1;
static mut WATER: i32 = 89;
static mut LAVA: i32 = 105;
static mut AIRS: [i32; 4] = [0; 4];
static mut NAIR: i32 = 1;

// Fixed root slots in the compiled root list (build-terrain-tables.mjs).
const R_AQ_BARRIER: i32 = 8;
const R_AQ_FLOODED: i32 = 9;
const R_AQ_SPREAD: i32 = 10;
const R_AQ_LAVA: i32 = 11;
const R_AQ_EXCLUSION: i32 = 12;
const R_AQ_SURFACE: i32 = 13;
// Fixed random-name slots: index 2 is 'minecraft:aquifer'.
const NAME_AQUIFER: i32 = 2;

const SURF_OFFSETS: [[i32; 2]; 13] = [
    [0, 0], [-2, -1], [-1, -1], [0, -1], [1, -1], [-3, 0], [-2, 0],
    [-1, 0], [1, 0], [-2, 1], [-1, 1], [0, 1], [1, 1],
];
const WAY_BELOW: i32 = -2048;
const MAX_GRID_CELLS: usize = 1024;
const SURF_CACHE: usize = 4096;

static mut AQ_LOC: [i32; 3 * MAX_GRID_CELLS] = [0; 3 * MAX_GRID_CELLS];
static mut AQ_LOC_SET: [u8; MAX_GRID_CELLS] = [0; MAX_GRID_CELLS];
static mut AQ_STATUS_LEVEL: [i32; MAX_GRID_CELLS] = [0; MAX_GRID_CELLS];
static mut AQ_STATUS_TYPE: [i32; MAX_GRID_CELLS] = [0; MAX_GRID_CELLS];
static mut AQ_STATUS_SET: [u8; MAX_GRID_CELLS] = [0; MAX_GRID_CELLS];
static mut SURF_KEY_X: [i32; SURF_CACHE] = [0; SURF_CACHE];
static mut SURF_KEY_Z: [i32; SURF_CACHE] = [0; SURF_CACHE];
static mut SURF_VAL: [i32; SURF_CACHE] = [0; SURF_CACHE];
static mut SURF_SET: [u8; SURF_CACHE] = [0; SURF_CACHE];

#[derive(Clone, Copy)]
struct Aq {
    min_y: i32,
    sea: i32,
    air: i32,
    water: i32,
    lava: i32,
    gw_level: i32,
    gw_type: i32,
    gl_level: i32,
    gl_type: i32,
    min_gx: i32,
    grid_sx: i32,
    min_gy: i32,
    grid_sy: i32,
    min_gz: i32,
    grid_sz: i32,
    skip_above: i32,
    fac_lo: u64,
    fac_hi: u64,
}

static mut AQ: Aq = Aq {
    min_y: 0,
    sea: 0,
    air: 0,
    water: 0,
    lava: 0,
    gw_level: 0,
    gw_type: 0,
    gl_level: 0,
    gl_type: 0,
    min_gx: 0,
    grid_sx: 0,
    min_gy: 0,
    grid_sy: 0,
    min_gz: 0,
    grid_sz: 0,
    skip_above: 0,
    fac_lo: 0,
    fac_hi: 0,
};
static mut AQ_READY: bool = false;

#[inline(always)]
unsafe fn eval_root(role: i32, x: f64, y: f64, z: f64) -> f32 {
    let op = ld_i32(at(ROOTS, (role as usize) * 4));
    d263::eval_op(op, x, y, z)
}

impl Aq {
    fn grid_x(&self, x: i32) -> i32 {
        x >> 4
    }
    fn from_grid_x(&self, g: i32, d: i32) -> i32 {
        (g << 4) + d
    }
    fn from_grid_y(&self, g: i32, d: i32) -> i32 {
        g * 12 + d
    }
    fn from_grid_z(&self, g: i32, d: i32) -> i32 {
        (g << 4) + d
    }
    fn global_status(&self, _x: i32, y: i32, _z: i32) -> (i32, i32) {
        // NoiseBasedChunkGenerator.createFluidPicker: y < Math.min(-54, seaLevel)
        if y < self.sea.min(-54) {
            (self.gl_level, self.gl_type)
        } else {
            (self.gw_level, self.gw_type)
        }
    }
    #[inline(always)]
    fn at(&self, level: i32, ty: i32, y: i32) -> i32 {
        if y < level {
            ty
        } else {
            self.air
        }
    }

    unsafe fn surface_level(&mut self, x: i32, z: i32) -> i32 {
        let bx = (x >> 2) << 2;
        let bz = (z >> 2) << 2;
        let slot = (((bx as u32).wrapping_mul(2654435761) ^ ((bz as u32).wrapping_mul(40503)))
            >> 4) as usize
            & (SURF_CACHE - 1);
        if SURF_SET[slot] != 0 && SURF_KEY_X[slot] == bx && SURF_KEY_Z[slot] == bz {
            return SURF_VAL[slot];
        }
        d263::bump_epoch();
        let v = eval_root(R_AQ_SURFACE, bx as f64, 0.0, bz as f64).floor() as i32;
        SURF_KEY_X[slot] = bx;
        SURF_KEY_Z[slot] = bz;
        SURF_VAL[slot] = v;
        SURF_SET[slot] = 1;
        v
    }

    unsafe fn max_surface_level(&mut self, x0: i32, z0: i32, x1: i32, z1: i32) -> i32 {
        let mut max = -2147483648i32;
        let mut x = x0;
        while x <= x1 {
            let mut z = z0;
            while z <= z1 {
                let v = self.surface_level(x, z);
                if v > max {
                    max = v;
                }
                z += 4;
            }
            x += 4;
        }
        max
    }

    #[inline(always)]
    fn index(&self, gx: i32, gy: i32, gz: i32) -> i32 {
        ((gy - self.min_gy) * self.grid_sz + (gz - self.min_gz)) * self.grid_sx
            + (gx - self.min_gx)
    }

    unsafe fn location(&mut self, index: i32) -> (i32, i32, i32) {
        let i = index as usize;
        if AQ_LOC_SET[i] != 0 {
            return (AQ_LOC[i * 3], AQ_LOC[i * 3 + 1], AQ_LOC[i * 3 + 2]);
        }
        let gx = self.min_gx + index % self.grid_sx;
        let rem = fldiv(index, self.grid_sx);
        let gz = self.min_gz + rem % self.grid_sz;
        let gy = self.min_gy + fldiv(rem, self.grid_sz);
        let lo = ((mth_seed(gx, gy, gz) as u64) ^ self.fac_lo) as u64;
        let mut rng = Xoro::new(lo, self.fac_hi);
        let x = self.from_grid_x(gx, rng.next_int_bound(10));
        let y = self.from_grid_y(gy, rng.next_int_bound(9));
        let z = self.from_grid_z(gz, rng.next_int_bound(10));
        AQ_LOC[i * 3] = x;
        AQ_LOC[i * 3 + 1] = y;
        AQ_LOC[i * 3 + 2] = z;
        AQ_LOC_SET[i] = 1;
        (x, y, z)
    }

    unsafe fn status(&mut self, index: i32) -> (i32, i32) {
        let i = index as usize;
        if AQ_STATUS_SET[i] != 0 {
            return (AQ_STATUS_LEVEL[i], AQ_STATUS_TYPE[i]);
        }
        let (x, y, z) = self.location(index);
        let s = self.compute_fluid(x, y, z);
        AQ_STATUS_LEVEL[i] = s.0;
        AQ_STATUS_TYPE[i] = s.1;
        AQ_STATUS_SET[i] = 1;
        s
    }

    unsafe fn exclusion_at(&self, x: i32, y: i32, z: i32) -> f32 {
        d263::bump_epoch();
        eval_root(R_AQ_EXCLUSION, x as f64, y as f64, z as f64)
    }
    unsafe fn floodedness_at(&self, x: i32, y: i32, z: i32) -> f32 {
        d263::bump_epoch();
        eval_root(R_AQ_FLOODED, x as f64, y as f64, z as f64)
    }
    unsafe fn spread_at(&self, x: i32, y: i32, z: i32) -> f32 {
        d263::bump_epoch();
        eval_root(R_AQ_SPREAD, x as f64, y as f64, z as f64)
    }
    unsafe fn lava_at(&self, x: i32, y: i32, z: i32) -> f32 {
        d263::bump_epoch();
        eval_root(R_AQ_LAVA, x as f64, y as f64, z as f64)
    }
    unsafe fn barrier_at(&self, x: i32, y: i32, z: i32) -> f32 {
        d263::bump_epoch();
        eval_root(R_AQ_BARRIER, x as f64, y as f64, z as f64)
    }

    unsafe fn compute_fluid(&mut self, x: i32, y: i32, z: i32) -> (i32, i32) {
        let global = self.global_status(x, y, z);
        let mut min_surface = 2147483647i32;
        let mut blocked = false;
        let y_above = y + 12;
        let y_below = y - 12;
        for off in SURF_OFFSETS.iter() {
            let ox = off[0];
            let oz = off[1];
            let sx = x + (ox << 4);
            let sz = z + (oz << 4);
            let surface = self.surface_level(sx, sz);
            let adjusted = surface + 8;
            let here = ox == 0 && oz == 0;
            if here && y_below > adjusted {
                return global;
            }
            let above = y_above > adjusted;
            if !above && !here {
                continue;
            }
            let fluid = self.global_status(sx, adjusted, sz);
            if self.at(fluid.0, fluid.1, adjusted) != self.air {
                if here {
                    blocked = true;
                }
                if above {
                    return fluid;
                }
            }
            if surface < min_surface {
                min_surface = surface;
            }
        }
        let level = self.compute_surface_level(x, y, z, global, min_surface, blocked);
        (level, self.fluid_type(x, y, z, global, level))
    }

    unsafe fn compute_surface_level(
        &mut self,
        x: i32,
        y: i32,
        z: i32,
        global: (i32, i32),
        min_surface: i32,
        blocked: bool,
    ) -> i32 {
        let mut d1: f64;
        let mut d2: f64;
        if self.exclusion_at(x, y, z) > 0.0 {
            d1 = -1.0;
            d2 = -1.0;
        } else {
            let distance = (self.surface_level(x, z) + 8 - y) as f64;
            let t = if blocked {
                let c = distance.max(0.0).min(64.0);
                (c - 0.0) / (64.0 - 0.0) * (0.0 - 1.0) + 1.0
            } else {
                0.0
            };
            let floodedness = (self.floodedness_at(x, y, z) as f64).max(-1.0).min(1.0);
            let w1 = (t - 1.0) / (0.0 - 1.0) * (0.8 - -0.3) + -0.3;
            let w2 = (t - 1.0) / (0.0 - 1.0) * (0.4 - -0.8) + -0.8;
            d1 = floodedness - w2;
            d2 = floodedness - w1;
        }
        if d2 > 0.0 {
            return global.0;
        }
        if d1 > 0.0 {
            return self.compute_randomized_surface_level(x, y, z, min_surface);
        }
        WAY_BELOW
    }

    unsafe fn compute_randomized_surface_level(
        &self,
        x: i32,
        y: i32,
        z: i32,
        max_level: i32,
    ) -> i32 {
        let qx = fldiv(x, 16);
        let qy = fldiv(y, 40);
        let qz = fldiv(z, 16);
        let base = qy * 40 + 20;
        let noise = (self.spread_at(qx, qy, qz) as f64) * 10.0;
        let quant = (noise / 3.0).floor() * 3.0;
        (base as f64 + quant).min(max_level as f64) as i32
    }

    unsafe fn fluid_type(
        &self,
        x: i32,
        y: i32,
        z: i32,
        global: (i32, i32),
        level: i32,
    ) -> i32 {
        let mut ty = global.1;
        if level <= -10 && level != WAY_BELOW && global.1 != self.lava {
            let qx = fldiv(x, 64);
            let qy = fldiv(y, 40);
            let qz = fldiv(z, 64);
            if (self.lava_at(qx, qy, qz) as f64).abs() > 0.3 {
                ty = self.lava;
            }
        }
        ty
    }

    unsafe fn calculate_pressure(
        &self,
        x: i32,
        y: i32,
        z: i32,
        barrier_cache: &mut Option<f32>,
        a: (i32, i32),
        b: (i32, i32),
    ) -> f64 {
        let state_a = self.at(a.0, a.1, y);
        let state_b = self.at(b.0, b.1, y);
        if (state_a == self.lava && state_b == self.water)
            || (state_a == self.water && state_b == self.lava)
        {
            return 2.0;
        }
        let d = (a.0 - b.0).abs() as f64;
        if d == 0.0 {
            return 0.0;
        }
        let avg = 0.5 * (a.0 as f64 + b.0 as f64);
        let delta = (y as f64 + 0.5) - avg;
        let half = d / 2.0;
        let s = half - delta.abs();
        let pressure: f64;
        if delta > 0.0 {
            let t = s;
            pressure = if t > 0.0 { t / 1.5 } else { t / 2.5 };
        } else {
            let t = 3.0 + s;
            pressure = if t > 0.0 { t / 3.0 } else { t / 10.0 };
        }
        let mut barrier = 0.0f64;
        if pressure >= -2.0 && pressure <= 2.0 {
            if barrier_cache.is_none() {
                *barrier_cache = Some(self.barrier_at(x, y, z));
            }
            barrier = barrier_cache.unwrap() as f64;
        }
        2.0 * (barrier + pressure)
    }

    /// `None` means the default solid block (stone).
    unsafe fn compute_substance(&mut self, x: i32, y: i32, z: i32, density: f32) -> Option<i32> {
        if density > 0.0 {
            return None;
        }
        let global = self.global_status(x, y, z);
        if y > self.skip_above {
            return Some(self.at(global.0, global.1, y));
        }
        if self.at(global.0, global.1, y) == self.lava {
            return Some(self.lava);
        }
        let gx = self.grid_x(x - 5);
        let gy = fldiv(y + 1, 12);
        let gz = self.grid_x(z - 5);
        let mut best_d = [2147483647.0f64; 4];
        let mut best_i = [-1i32; 4];
        let mut i = 0;
        while i <= 1 {
            let mut j = -1;
            while j <= 1 {
                let mut k = 0;
                while k <= 1 {
                    let index = self.index(gx + i, gy + j, gz + k);
                    let (lx, ly, lz) = self.location(index);
                    let dx = (lx - x) as f64;
                    let dy = (ly - y) as f64;
                    let dz = (lz - z) as f64;
                    let dist = dx * dx + dy * dy + dz * dz;
                    let mut q = 0;
                    while q < 4 {
                        if dist < best_d[q] {
                            let mut r = 3;
                            while r > q {
                                best_d[r] = best_d[r - 1];
                                best_i[r] = best_i[r - 1];
                                r -= 1;
                            }
                            best_d[q] = dist;
                            best_i[q] = index;
                            break;
                        }
                        q += 1;
                    }
                    k += 1;
                }
                j += 1;
            }
            i += 1;
        }
        let s0 = self.status(best_i[0]);
        let sim01 = 1.0 - (best_d[1] - best_d[0]) / 25.0;
        let candidate = self.at(s0.0, s0.1, y);
        if sim01 <= 0.0 {
            return Some(candidate);
        }
        if candidate == self.water {
            let below = self.global_status(x, y - 1, z);
            if self.at(below.0, below.1, y - 1) == self.lava {
                return Some(candidate);
            }
        }
        let s1 = self.status(best_i[1]);
        let mut pc: Option<f32> = None;
        let mut pressure = sim01 * self.calculate_pressure(x, y, z, &mut pc, s0, s1);
        if (density as f64) + pressure > 0.0 {
            return None;
        }
        let sim02 = 1.0 - (best_d[2] - best_d[0]) / 25.0;
        let s2 = self.status(best_i[2]);
        if sim02 > 0.0 {
            pressure = sim01 * sim02 * self.calculate_pressure(x, y, z, &mut pc, s0, s2);
            if (density as f64) + pressure > 0.0 {
                return None;
            }
        }
        let sim12 = 1.0 - (best_d[2] - best_d[1]) / 25.0;
        if sim12 > 0.0 {
            pressure = sim01 * sim12 * self.calculate_pressure(x, y, z, &mut pc, s1, s2);
            if (density as f64) + pressure > 0.0 {
                return None;
            }
        }
        Some(candidate)
    }
}

unsafe fn build_aquifer(cx: i32, cz: i32) -> i32 {
    let aq = &mut AQ;
    aq.min_y = MIN_Y;
    aq.sea = SEA;
    aq.water = WATER;
    aq.lava = LAVA;
    aq.gw_level = SEA;
    aq.gw_type = WATER;
    aq.gl_level = -54;
    aq.gl_type = LAVA;
    aq.air = AIRS[0];
    // Factory: Xoroshiro263.fromHashOf(rootFactory, 'minecraft:aquifer')
    // .forkPositional() — the harness resolves it into the seed table (name 2).
    let base = at(SEEDS, (NAME_AQUIFER as usize) * 16);
    aq.fac_lo = (ld_i32(at(base, 0)) as u32 as u64) | ((ld_i32(at(base, 4)) as u32 as u64) << 32);
    aq.fac_hi = (ld_i32(at(base, 8)) as u32 as u64) | ((ld_i32(at(base, 12)) as u32 as u64) << 32);
    let min_block_x = cx * 16;
    let min_block_z = cz * 16;
    aq.min_gx = aq.grid_x(min_block_x - 5);
    let max_gx = aq.grid_x(min_block_x + 15 - 5) + 1;
    aq.grid_sx = max_gx - aq.min_gx + 1;
    aq.min_gy = fldiv(MIN_Y + 1, 12) - 1;
    let max_gy = fldiv(MIN_Y + HEIGHT + 1, 12) + 1;
    aq.grid_sy = max_gy - aq.min_gy + 1;
    aq.min_gz = aq.grid_x(min_block_z - 5);
    let max_gz = aq.grid_x(min_block_z + 15 - 5) + 1;
    aq.grid_sz = max_gz - aq.min_gz + 1;
    let size = (aq.grid_sx * aq.grid_sy * aq.grid_sz) as usize;
    if size > MAX_GRID_CELLS {
        return -2;
    }
    let mut i = 0;
    while i < size {
        AQ_LOC_SET[i] = 0;
        AQ_STATUS_SET[i] = 0;
        i += 1;
    }
    let mut i = 0;
    while i < SURF_CACHE {
        SURF_SET[i] = 0;
        i += 1;
    }
    let max_surface = aq.max_surface_level(
        aq.from_grid_x(aq.min_gx, 0),
        aq.from_grid_z(aq.min_gz, 0),
        aq.from_grid_x(max_gx, 9),
        aq.from_grid_z(max_gz, 9),
    );
    let adjusted = max_surface + 8;
    aq.skip_above = aq.from_grid_y(fldiv(adjusted + 12, 12) - 1, 11) - 1;
    AQ_READY = true;
    0
}

// ---------------------------------------------------------------------------
// exports
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn aquifer26_version() -> i32 {
    1
}

/// Install the compiled terrain table file, the seed-dependent root op indices
/// (plan.roots), the per-name random factory seed table and the world window.
/// Returns 0 on success, negative on a bad table.
#[no_mangle]
pub extern "C" fn aquifer26_setup(
    bin: i32,
    bin_len: i32,
    roots: i32,
    nroots: i32,
    seeds: i32,
    min_y: i32,
    height: i32,
    sea: i32,
) -> i32 {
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
        if nscalars < 11 {
            return -4;
        }
        let sp = p + 12;
        if sp + (nscalars as usize) * 4 > p + len {
            return -4;
        }
        STONE = ld_i32(sp);
        WATER = ld_i32(sp + 4);
        LAVA = ld_i32(sp + 8);
        NAIR = ld_i32(sp + 28);
        let mut i = 0;
        while i < NAIR && i < 4 {
            AIRS[i as usize] = ld_i32(sp + 32 + (i as usize) * 4);
            i += 1;
        }
        ROOTS = as_ptr(roots);
        NROOTS = nroots;
        SEEDS = as_ptr(seeds);
        MIN_Y = min_y;
        HEIGHT = height;
        SEA = sea;
        AQ_READY = false;
        if nroots < 14 || height <= 0 || height > 512 {
            return -5;
        }
    }
    0
}

/// Build the per-chunk aquifer (same grid the JS Aquifer263 constructor makes).
#[no_mangle]
pub extern "C" fn aquifer26_reset(cx: i32, cz: i32) -> i32 {
    unsafe {
        if ROOTS == 0 || SEEDS == 0 {
            return -1;
        }
        build_aquifer(cx, cz)
    }
}

#[no_mangle]
pub extern "C" fn aquifer26_ready() -> i32 {
    unsafe {
        if AQ_READY {
            1
        } else {
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn aquifer26_surface_level(x: i32, z: i32) -> i32 {
    unsafe {
        if !AQ_READY {
            return 0;
        }
        let aq = &mut AQ;
        aq.surface_level(x, z)
    }
}

/// `density` is the block's final density (f32). Returns a block state id, or
/// -1 when the aquifer keeps the default solid block (JS null).
#[no_mangle]
pub extern "C" fn aquifer26_compute_substance(x: i32, y: i32, z: i32, density: f32) -> i32 {
    unsafe {
        if !AQ_READY {
            return -1;
        }
        let aq = &mut AQ;
        match aq.compute_substance(x, y, z, density) {
            Some(s) => s,
            None => -1,
        }
    }
}

/// Fill one chunk's block fluid assignment. `density_ptr` is f32[16*height*16]
/// and `out_ptr` is i32[16*height*16], both indexed lx + lz*16 + iy*256.
#[no_mangle]
pub extern "C" fn aquifer26_fill(cx: i32, cz: i32, density_ptr: i32, out_ptr: i32) -> i32 {
    unsafe {
        let rc = build_aquifer(cx, cz);
        if rc != 0 {
            return rc;
        }
        let dens = as_ptr(density_ptr);
        let out = as_ptr(out_ptr);
        let height = HEIGHT;
        let min_y = MIN_Y;
        let aq = &mut AQ;
        let mut lz = 0;
        while lz < 16 {
            let mut lx = 0;
            while lx < 16 {
                let x = cx * 16 + lx;
                let z = cz * 16 + lz;
                let base = (lx | (lz << 4)) as usize;
                let mut iy = 0;
                while iy < height {
                    let idx = base | ((iy as usize) << 8);
                    let d = ld_f32(at(dens, idx * 4));
                    let v = match aq.compute_substance(x, min_y + iy, z, d) {
                        Some(s) => s,
                        None => -1,
                    };
                    core::ptr::write_unaligned(at(out, idx * 4) as *mut i32, v);
                    iy += 1;
                }
                lx += 1;
            }
            lz += 1;
        }
    }
    0
}
