// terrain.rs — 26.3 terrain stage in Rust: aquifer, material rules and carvers.
//
// This is a line-for-line port of our own JS stage
// (app/js/local/vanilla26/{aquifer263,material263,carver263}.js). The numeric
// core it calls (density tree, climate grid, biome search) is d263.rs.
//
// The data that drives the passes is compiled once by
// tools/build-terrain-tables.mjs into app/data/mc263-terrain.bin; this module
// parses that file at start-up (`terrain26_setup`) and evaluates it in
// `terrain26_chunk`. The JS side uploads the seed-dependent tables (density op
// array, per-name random factory seeds, the sine table) and the per-chunk
// output pointers.
//
// Everything is caller-supplied linear memory: no allocator, no std heap.
#![allow(static_mut_refs)]
#![allow(clippy::too_many_arguments)]

use crate::d263;

// ---------------------------------------------------------------------------
// linear memory helpers
// ---------------------------------------------------------------------------

#[inline(always)]
unsafe fn ld_i32(p: usize) -> i32 {
    core::ptr::read_unaligned(p as *const i32)
}
#[inline(always)]
unsafe fn ld_u16(p: usize) -> u16 {
    core::ptr::read_unaligned(p as *const u16)
}
#[inline(always)]
unsafe fn st_u16(p: usize, v: u16) {
    core::ptr::write_unaligned(p as *mut u16, v)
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
unsafe fn st_u8(p: usize, v: u8) {
    *((p) as *mut u8) = v;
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
// random
// ---------------------------------------------------------------------------

/// 26.3 xoroshiro128++ (the stream noise263.js uses).
#[derive(Clone, Copy)]
pub struct Xoro {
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
    fn next_bits(&mut self, bits: u32) -> u64 {
        self.next_long() >> (64 - bits)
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
}

/// Java Mth.getSeed for a block position.
#[inline(always)]
fn mth_seed(x: i32, y: i32, z: i32) -> i64 {
    let l = ((x.wrapping_mul(3129871)) as i64) ^ ((z as i64).wrapping_mul(116129781)) ^ (y as i64);
    let square = l.wrapping_mul(l);
    square
        .wrapping_mul(42317861)
        .wrapping_add(l.wrapping_mul(11))
        .wrapping_shr(16)
}

/// java.util.Random (48-bit LCG) as carver263.js drives it.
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

// ---------------------------------------------------------------------------
// tables (loaded by terrain26_setup)
// ---------------------------------------------------------------------------

static mut MAT: usize = 0; // i32 records, 16 each
static mut MAT_N: i32 = 0;
static mut POOL: usize = 0;
static mut BIOME_IDS: usize = 0;
static mut BIOME_ROW_N: i32 = 0;
static mut CARV: usize = 0;
static mut ROOTS: usize = 0;
static mut NROOTS: i32 = 0;
static mut SEEDS: usize = 0;
static mut SINT: usize = 0;
static mut BOUNDS: usize = 0;
static mut OFFS: usize = 0;
static mut MIN_Y: i32 = 0;
static mut HEIGHT: i32 = 0;
static mut SEA: i32 = 0;
static mut GRIDS: i32 = 0;
static mut D263_TABLES: [usize; 9] = [0; 9];
static mut D263_HAVE: bool = false;
static mut DENS: usize = 0;
static mut OUT_BLOCKS: usize = 0;
static mut OUT_BIOMES: usize = 0;
static mut ROOT_RULE: i32 = 0;

static mut STONE: i32 = 1;
static mut WATER: i32 = 89;
static mut LAVA: i32 = 105;
static mut BEDROCK: i32 = 88;
static mut GRASS: i32 = 8;
static mut MYCELIUM: i32 = 10652;
static mut DIRT: i32 = 10;
static mut AIRS: [i32; 4] = [0; 4];
static mut NAIR: i32 = 1;

// Root roles inside the fixed prefix of the bin root list.
const R_FINAL: i32 = 0;
const R_CLIMATE0: i32 = 1;
const R_PRELIM: i32 = 7;
const R_AQ_BARRIER: i32 = 8;
const R_AQ_FLOODED: i32 = 9;
const R_AQ_SPREAD: i32 = 10;
const R_AQ_LAVA: i32 = 11;
const R_AQ_EXCLUSION: i32 = 12;
const R_AQ_SURFACE: i32 = 13;
const R_NOISE_SURFACE: i32 = 14;
const R_NOISE_SECONDARY: i32 = 15;
// Fixed slots in the random-name table (build-terrain-tables.mjs writes them).
const NAME_ORE: i32 = 0;
const NAME_SURFACE: i32 = 1;
const NAME_AQUIFER: i32 = 2;

// ---------------------------------------------------------------------------
// workspace
// ---------------------------------------------------------------------------

const MAX_CELLS: usize = 6 * 1536;
static mut CELLS: [i32; MAX_CELLS] = [0; MAX_CELLS];
static mut ROWS: [i32; 1536] = [0; 1536];
static mut COL: [i32; 512] = [0; 512];
static mut RUN_BELOW: [i32; 512] = [0; 512];
static mut TOPS: [i32; 256] = [0; 256];
static mut AQ_LOC: [i32; 3 * 1024] = [0; 3 * 1024];
static mut AQ_LOC_SET: [u8; 1024] = [0; 1024];
static mut AQ_STATUS_LEVEL: [i32; 1024] = [0; 1024];
static mut AQ_STATUS_TYPE: [i32; 1024] = [0; 1024];
static mut AQ_STATUS_SET: [u8; 1024] = [0; 1024];
static mut SURF_KEY_X: [i32; 4096] = [0; 4096];
static mut SURF_KEY_Z: [i32; 4096] = [0; 4096];
static mut SURF_VAL: [i32; 4096] = [0; 4096];
static mut SURF_SET: [u8; 4096] = [0; 4096];
const MASK_MAX: usize = 16 * 384 * 16;
// Large terrain scratch arrays live at 26.0625..27.0625 MiB (see fixedmem.rs).
const TERRAIN_ARENA_BASE: usize = 26 * 1024 * 1024 + 64 * 1024;
const TERRAIN_ARENA_LIMIT: usize = 1024 * 1024;
#[repr(C)]
struct TerrainArena {
    mask: [u8; MASK_MAX],
    order: [i32; MASK_MAX],
    col_cells: [i32; MASK_MAX],
}
const _: () = assert!(core::mem::size_of::<TerrainArena>() <= TERRAIN_ARENA_LIMIT);
static mut MASK: crate::fixedmem::Fixed<[u8; MASK_MAX]> =
    crate::fixedmem::Fixed::new(TERRAIN_ARENA_BASE + core::mem::offset_of!(TerrainArena, mask));
static mut ORDER: crate::fixedmem::Fixed<[i32; MASK_MAX]> =
    crate::fixedmem::Fixed::new(TERRAIN_ARENA_BASE + core::mem::offset_of!(TerrainArena, order));
static mut ORDER_N: i32 = 0;
static mut COL_CELLS: crate::fixedmem::Fixed<[i32; MASK_MAX]> =
    crate::fixedmem::Fixed::new(TERRAIN_ARENA_BASE + core::mem::offset_of!(TerrainArena, col_cells));
static mut COL_START: [i32; 257] = [0; 257];
static mut COL_ORDER: [i32; 256] = [0; 256];
static mut COL_SEEN: [u8; 256] = [0; 256];
static mut NCOL: i32 = 0;
static mut WIDTHS: [f32; 512] = [0.0; 512];

#[inline(always)]
unsafe fn eval_root(role: i32, x: f64, y: f64, z: f64) -> f32 {
    let op = ld_i32(at(ROOTS, (role as usize) * 4));
    d263::eval_op(op, x, y, z)
}

#[inline(always)]
unsafe fn eval_op_root(op: i32, x: f64, y: f64, z: f64) -> f32 {
    d263::eval_op(op, x, y, z)
}

const AIRBITS_N: usize = 2048;
static mut AIR_BITS: [u32; AIRBITS_N] = [0; AIRBITS_N];

#[inline(always)]
unsafe fn is_air(state: i32) -> bool {
    let s = state as u32 as usize;
    if s < AIRBITS_N * 32 {
        ((AIR_BITS[s >> 5] >> (s & 31)) & 1) != 0
    } else {
        false
    }
}

// ---------------------------------------------------------------------------
// aquifer
// ---------------------------------------------------------------------------

const SURF_OFFSETS: [[i32; 2]; 13] = [
    [0, 0], [-2, -1], [-1, -1], [0, -1], [1, -1], [-3, 0], [-2, 0],
    [-1, 0], [1, 0], [-2, 1], [-1, 1], [0, 1], [1, 1],
];
const WAY_BELOW: i32 = -2048;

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
        if y < -54 {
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
            & 4095;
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
            let floodedness =
                (self.floodedness_at(x, y, z) as f64).max(-1.0).min(1.0);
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

unsafe fn new_aquifer(cx: i32, cz: i32) -> Option<Aq> {
    let min_y = MIN_Y;
    let height = HEIGHT;
    let sea = SEA;
    // Factory: Xoroshiro263.fromHashOf(rootFactory, 'minecraft:aquifer')
    // .forkPositional() — the bridge resolves it into the seed table (name 2).
    let base = at(SEEDS, (NAME_AQUIFER as usize) * 16);
    let fac_lo = (ld_i32(at(base, 0)) as u32 as u64) | ((ld_i32(at(base, 4)) as u32 as u64) << 32);
    let fac_hi = (ld_i32(at(base, 8)) as u32 as u64) | ((ld_i32(at(base, 12)) as u32 as u64) << 32);
    let min_block_x = cx * 16;
    let min_block_z = cz * 16;
    let mut aq = Aq {
        min_y,
        sea,
        air: 0,
        water: WATER,
        lava: LAVA,
        gw_level: sea,
        gw_type: WATER,
        gl_level: -54,
        gl_type: LAVA,
        min_gx: 0,
        grid_sx: 0,
        min_gy: 0,
        grid_sy: 0,
        min_gz: 0,
        grid_sz: 0,
        skip_above: 0,
        fac_lo,
        fac_hi,
    };
    aq.air = AIRS[0];
    aq.min_gx = aq.grid_x(min_block_x - 5);
    let max_gx = aq.grid_x(min_block_x + 15 - 5) + 1;
    aq.grid_sx = max_gx - aq.min_gx + 1;
    aq.min_gy = fldiv(min_y + 1, 12) - 1;
    let max_gy = fldiv(min_y + height + 1, 12) + 1;
    aq.grid_sy = max_gy - aq.min_gy + 1;
    aq.min_gz = aq.grid_x(min_block_z - 5);
    let max_gz = aq.grid_x(min_block_z + 15 - 5) + 1;
    aq.grid_sz = max_gz - aq.min_gz + 1;
    let size = (aq.grid_sx * aq.grid_sy * aq.grid_sz) as usize;
    if size > 1024 {
        return None;
    }
    let mut i = 0;
    while i < size {
        AQ_LOC_SET[i] = 0;
        AQ_STATUS_SET[i] = 0;
        i += 1;
    }
    let mut i = 0;
    while i < 4096 {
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
    Some(aq)
}

// ---------------------------------------------------------------------------
// material rules
// ---------------------------------------------------------------------------

#[derive(Clone, Copy)]
struct RC {
    x: i32,
    y: i32,
    z: i32,
    biome: i32,
    surface_depth: i32,
    secondary: f32,
    min_surface: i32,
    water_height: i32,
    stone_above: i32,
    stone_below: i32,
    grad_x: i32,
    grad_z: i32,
}

const INT_MIN: i32 = -2147483648;

#[inline(always)]
unsafe fn rec_field(idx: i32, field: usize) -> i32 {
    ld_i32(at(MAT, (idx as usize) * 64 + field * 4))
}
#[inline(always)]
unsafe fn pool_at(i: i32) -> i32 {
    ld_i32(at(POOL, (i as usize) * 4))
}

unsafe fn anchor(mode: i32, v: i32, below_top_extra: i32) -> i32 {
    match mode {
        0 => v,
        1 => MIN_Y + v,
        _ => MIN_Y + HEIGHT - below_top_extra - v,
    }
}

unsafe fn cond_eval(idx: i32, rc: &RC) -> bool {
    let kind = rec_field(idx, 0);
    match kind {
        64 => false,
        65 => !cond_eval(rec_field(idx, 1), rc),
        66 => {
            let start = rec_field(idx, 1);
            let n = rec_field(idx, 2);
            let mut i = 0;
            while i < n {
                if pool_at(start + i) == rc.biome {
                    return true;
                }
                i += 1;
            }
            false
        }
        67 => {
            let ceiling = rec_field(idx, 1) != 0;
            let add = rec_field(idx, 2) != 0;
            let range = rec_field(idx, 3);
            let offset = rec_field(idx, 4);
            let base = if ceiling { rc.stone_below } else { rc.stone_above };
            let sd = if add { rc.surface_depth } else { 0 };
            let sec = if range != 0 {
                (((rc.secondary as f64 + 1.0) / 2.0 * range as f64).trunc()) as i32
            } else {
                0
            };
            base <= 1 + offset + sd + sec
        }
        68 => {
            let add = rec_field(idx, 1) != 0;
            let offset = rec_field(idx, 2);
            let mult = rec_field(idx, 3);
            if rc.water_height == INT_MIN {
                return true;
            }
            let a = if add { rc.stone_above } else { 0 };
            rc.y + a >= rc.water_height + offset + rc.surface_depth * mult
        }
        69 => {
            let add = rec_field(idx, 1) != 0;
            let mode = rec_field(idx, 2);
            let val = rec_field(idx, 3);
            let mult = rec_field(idx, 4);
            let anchor = anchor(mode, val, 0);
            let a = if add { rc.stone_above } else { 0 };
            rc.y + a >= anchor + rc.surface_depth * mult
        }
        70 => {
            let t_mode = rec_field(idx, 1);
            let t_val = rec_field(idx, 2);
            let f_mode = rec_field(idx, 3);
            let f_val = rec_field(idx, 4);
            let name = rec_field(idx, 5);
            let true_y = anchor(t_mode, t_val, 0);
            let false_y = anchor(f_mode, f_val, 0);
            if rc.y <= true_y {
                return true;
            }
            if rc.y >= false_y {
                return false;
            }
            let p = (rc.y - true_y) as f64 / (false_y - true_y) as f64;
            let mut rng = xoro_at(name, rc.x, rc.y, rc.z);
            rng.next_float() < 1.0 - p
        }
        71 => {
            let root = rec_field(idx, 1);
            let is3d = rec_field(idx, 2) != 0;
            let min = ld_f32(at(MAT, (idx as usize) * 64 + 12));
            let max = ld_f32(at(MAT, (idx as usize) * 64 + 16));
            d263::bump_epoch();
            let op = ld_i32(at(ROOTS, (root as usize) * 4));
            let v = if is3d {
                eval_op_root(op, rc.x as f64, rc.y as f64, rc.z as f64)
            } else {
                eval_op_root(op, rc.x as f64, 0.0, rc.z as f64)
            };
            v >= min && v <= max
        }
        72 => rc.y >= rc.min_surface,
        73 => rc.surface_depth <= 0,
        74 => rc.grad_x <= -4 || rc.grad_z >= 4,
        _ => false,
    }
}

#[inline(always)]
unsafe fn xoro_at(name: i32, x: i32, y: i32, z: i32) -> Xoro {
    let base = at(SEEDS, (name as usize) * 16);
    let lo = (ld_i32(base) as u32 as u64) | ((ld_i32(at(base, 4)) as u32 as u64) << 32);
    let hi = (ld_i32(at(base, 8)) as u32 as u64) | ((ld_i32(at(base, 12)) as u32 as u64) << 32);
    Xoro::new((mth_seed(x, y, z) as u64) ^ lo, hi)
}

/// Evaluate one material rule record. -1 means "no result".
unsafe fn rule_eval(idx: i32, rc: &RC) -> i32 {
    let kind = rec_field(idx, 0);
    match kind {
        0 => -1,
        1 => {
            let n = rec_field(idx, 1);
            let start = rec_field(idx, 2);
            let mut i = 0;
            while i < n {
                let v = rule_eval(pool_at(start + i), rc);
                if v >= 0 {
                    return v;
                }
                i += 1;
            }
            -1
        }
        2 => {
            if cond_eval(rec_field(idx, 1), rc) {
                rule_eval(rec_field(idx, 2), rc)
            } else {
                -1
            }
        }
        3 => rec_field(idx, 1),
        4 => ore_vein(idx, rc),
        6 => {
            if cond_eval(rec_field(idx, 1), rc) {
                1
            } else {
                -1
            }
        }
        _ => -1,
    }
}

unsafe fn ore_vein(idx: i32, rc: &RC) -> i32 {
    let d_root = rec_field(idx, 1);
    let r_root = rec_field(idx, 2);
    let f_root = rec_field(idx, 3);
    let raw = rec_field(idx, 4);
    let ore = rec_field(idx, 5);
    let filler = rec_field(idx, 6);
    let chance = ld_f32(at(MAT, (idx as usize) * 64 + 28));
    // All three ore roots are sampled at the same block position, so one
    // epoch lets them share the pure sub-expression cache.
    d263::bump_epoch();
    let d = eval_root(d_root, rc.x as f64, rc.y as f64, rc.z as f64);
    if d <= 0.0 {
        return -1;
    }
    let mut rng = xoro_at(NAME_ORE, rc.x, rc.y, rc.z);
    if rng.next_float() > d as f64 {
        return -1;
    }
    let rich = eval_root(r_root, rc.x as f64, rc.y as f64, rc.z as f64);
    if rng.next_float() < rich as f64 {
        if eval_root(f_root, rc.x as f64, rc.y as f64, rc.z as f64) < 0.0 {
            return if rng.next_float() < chance as f64 {
                raw
            } else {
                ore
            };
        }
    }
    filler
}

#[inline(always)]
unsafe fn col_top(lx: i32, lz: i32) -> i32 {
    TOPS[(lz * 16 + lx) as usize]
}

unsafe fn biome_at(x: i32, y: i32, z: i32) -> i32 {
    let sy = fldiv(y - MIN_Y, 16).max(0).min((HEIGHT >> 4) - 1);
    let qy = (y - MIN_Y - sy * 16) >> 2;
    let qx = (x & 15) >> 2;
    let qz = (z & 15) >> 2;
    let id = ld_u8(at(OUT_BIOMES, (((sy * 4 + qy) * 16) + qz * 4 + qx) as usize)) as i32;
    id
}

unsafe fn surface_depth_at(x: i32, z: i32) -> i32 {
    d263::bump_epoch();
    let n = (eval_root(R_NOISE_SURFACE, x as f64, 0.0, z as f64) as f64) * 2.75 + 3.0;
    let mut rng = xoro_at(NAME_SURFACE, x, 0, z);
    let r = rng.next_double() * 0.25;
    (n + r).trunc() as i32
}

unsafe fn surface_secondary_at(x: i32, z: i32) -> f32 {
    d263::bump_epoch();
    eval_root(R_NOISE_SECONDARY, x as f64, 0.0, z as f64)
}

unsafe fn min_surface_at(x: i32, z: i32, surface_depth: i32) -> i32 {
    d263::bump_epoch();
    let level = eval_root(R_PRELIM, x as f64, 0.0, z as f64);
    level.floor() as i32 + surface_depth - 8
}

static mut COL_SURF_DEPTH: [i32; 256] = [0; 256];
static mut COL_SECONDARY: [f32; 256] = [0.0; 256];

unsafe fn apply_column(x: i32, z: i32, height: i32, top: i32) -> () {
    let surface_depth = surface_depth_at(x, z);
    let secondary = surface_secondary_at(x, z);
    let min_surface = min_surface_at(x, z, surface_depth);
    let biome = biome_at(x, MIN_Y + top + 1, z);
    let lx = x & 15;
    let lz = z & 15;
    COL_SURF_DEPTH[(lz * 16 + lx) as usize] = surface_depth;
    COL_SECONDARY[(lz * 16 + lx) as usize] = secondary;
    // JS computes gradientX from (lx+1) clamped to 15, (lx-1) clamped to 0.
    let grad_x = col_top((lx + 1).min(15), lz) - col_top((lx - 1).max(0), lz);
    let grad_z = col_top(lx, (lz + 1).min(15)) - col_top(lx, (lz - 1).max(0));

    let run_below = core::ptr::addr_of_mut!(RUN_BELOW) as *mut i32;
    *run_below = 0;
    let mut i = 1;
    while i < height {
        let prev = COL[(i - 1) as usize];
        *run_below.add(i as usize) = if !is_air(prev) && prev != WATER && prev != LAVA {
            *run_below.add(i as usize - 1) + 1
        } else {
            0
        };
        i += 1;
    }

    let mut stone_above = 0;
    let mut water_height = INT_MIN;
    let mut i = top;
    while i >= 0 {
        let st = COL[i as usize];
        let y = MIN_Y + i;
        if is_air(st) {
            stone_above = 0;
            water_height = INT_MIN;
            i -= 1;
            continue;
        }
        if st == WATER || st == LAVA {
            if water_height == INT_MIN {
                water_height = y + 1;
            }
            i -= 1;
            continue;
        }
        stone_above += 1;
        let stone_below = 1 + *run_below.add(i as usize);
        let rc = RC {
            x,
            y,
            z,
            biome,
            surface_depth,
            secondary,
            min_surface,
            water_height,
            stone_above,
            stone_below,
            grad_x,
            grad_z,
        };
        let out = rule_eval(ROOT_RULE, &rc);
        if out >= 0 {
            COL[i as usize] = out;
        }
        i -= 1;
    }
}

unsafe fn top_at(height: i32, lx: i32, lz: i32) -> i32 {
    let base = (lx + lz * 16) as usize;
    let mut i = height - 1;
    while i >= 0 {
        if ld_u16(at(OUT_BLOCKS, (base + ((i as usize) << 8)) * 2)) != 0 {
            return MIN_Y + i + 1;
        }
        i -= 1;
    }
    MIN_Y
}

/// MaterialSystem.topMaterial: one rule evaluation with the carving shape.
unsafe fn top_material_at(
    x: i32,
    y: i32,
    z: i32,
    under_fluid: bool,
    height: i32,
) -> i32 {
    let lx = x & 15;
    let lz = z & 15;
    let cidx = (lz * 16 + lx) as usize;
    let surface_depth = COL_SURF_DEPTH[cidx];
    let secondary = COL_SECONDARY[cidx];
    let rc = RC {
        x,
        y,
        z,
        biome: biome_at(x, y, z),
        surface_depth,
        secondary,
        min_surface: y,
        water_height: if under_fluid { y + 1 } else { INT_MIN },
        stone_above: 1,
        stone_below: 1,
        grad_x: top_at(height, (lx + 1).min(15), lz) - top_at(height, (lx - 1).max(0), lz),
        grad_z: top_at(height, lx, (lz + 1).min(15)) - top_at(height, lx, (lz - 1).max(0)),
    };
    rule_eval(ROOT_RULE, &rc)
}

// ---------------------------------------------------------------------------
// carvers
// ---------------------------------------------------------------------------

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

/// Sine table lookup (the table uploaded from JS) for other modules.
pub(crate) unsafe fn sin_tbl(v: f32) -> f32 {
    m_sin(v)
}

/// Pointer to the uploaded sine table (set by terrain26_setup / features26_setup).
pub(crate) fn sin_table_ptr() -> usize {
    unsafe { SINT }
}

pub(crate) fn set_sin_table(ptr: usize) {
    unsafe { SINT = ptr; }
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
    let mut i = 0;
    while i < 256 {
        COL_SEEN[i] = 0;
        i += 1;
    }
    NCOL = 0;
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

unsafe fn apply_carving_mask(height: i32) {
    if ORDER_N == 0 {
        return;
    }
    // Group cells by column, in first-touch order.
    let mut counts = [0i32; 256];
    let mut i = 0;
    while i < ORDER_N {
        let cell = ORDER[i as usize];
        counts[(cell & 255) as usize] += 1;
        i += 1;
    }
    let mut start = 0;
    let mut c = 0;
    while c < 256 {
        COL_START[c] = start;
        start += counts[c];
        c += 1;
    }
    COL_START[256] = start;
    let mut fill = [0i32; 256];
    i = 0;
    while i < ORDER_N {
        let cell = ORDER[i as usize];
        let col = (cell & 255) as usize;
        if COL_SEEN[col] == 0 {
            COL_SEEN[col] = 1;
            COL_ORDER[NCOL as usize] = col as i32;
            NCOL += 1;
        }
        COL_CELLS[(COL_START[col] + fill[col]) as usize] = cell >> 8;
        fill[col] += 1;
        i += 1;
    }
    // Sort each column's y list descending (insertion sort; lists are short).
    let mut k = 0;
    while k < NCOL {
        let col = COL_ORDER[k as usize] as usize;
        let lo = COL_START[col];
        let hi = COL_START[col + 1];
        let mut a = lo + 1;
        while a < hi {
            let v = COL_CELLS[a as usize];
            let mut b = a;
            while b > lo && COL_CELLS[(b - 1) as usize] < v {
                COL_CELLS[b as usize] = COL_CELLS[(b - 1) as usize];
                b -= 1;
            }
            COL_CELLS[b as usize] = v;
            a += 1;
        }
        k += 1;
    }
    // The cell mask is cleared from the touched entries at the end, so the
    // next chunk starts with an all-zero mask without a full 96 KiB wipe.
    let mut k = 0;
    while k < NCOL {
        let col = COL_ORDER[k as usize] as usize;
        let lx = (col & 15) as i32;
        let lz = (col >> 4) as i32;
        let x0 = lx;
        let z0 = lz;
        let mut has_grass = false;
        let lo = COL_START[col];
        let hi = COL_START[col + 1];
        let mut a = lo;
        while a < hi {
            let iy = COL_CELLS[a as usize];
            let y = iy + MIN_Y;
            let idx = at(OUT_BLOCKS, ((lx + lz * 16 + (y - MIN_Y) * 256) as usize) * 2);
            let old = ld_u16(idx) as i32;
            if old == BEDROCK {
                a += 1;
                continue;
            }
            if old == GRASS || old == MYCELIUM {
                has_grass = true;
            }
            // Carving always uses the same column x/z as the mask.
            let gx = x0 + cx_base();
            let gz = z0 + cz_base();
            let sub = aq_compute(gx, y, gz, 0.0);
            let sub = match sub {
                Some(s) => s,
                None => {
                    a += 1;
                    continue;
                }
            };
            st_u16(idx, sub as u16);
            if !has_grass || y <= MIN_Y {
                a += 1;
                continue;
            }
            let below = at(idx, 0) - 512;
            if ld_u16(below) as i32 != DIRT {
                a += 1;
                continue;
            }
            let under_fluid = sub == WATER || sub == LAVA;
            let top = top_material_at(gx, y - 1, gz, under_fluid, height);
            if top >= 0 {
                st_u16(below, top as u16);
            }
            a += 1;
        }
        k += 1;
    }
    let mut ci = 0;
    while ci < ORDER_N {
        let cell = ORDER[ci as usize];
        let iy = cell >> 8;
        let lx = cell & 15;
        let lz = (cell >> 4) & 15;
        MASK[(lx + lz * 16 + iy * 256) as usize] = 0;
        ci += 1;
    }
    ORDER_N = 0;
}

// Chunk base registers used by the carving apply pass.
static mut CX: i32 = 0;
static mut CZ: i32 = 0;
#[inline(always)]
fn cx_base() -> i32 {
    unsafe { CX * 16 }
}
#[inline(always)]
fn cz_base() -> i32 {
    unsafe { CZ * 16 }
}

// The aquarium instance for the current chunk, used by the carving apply pass.
static mut AQ_CUR: usize = 0;

unsafe fn aq_compute(x: i32, y: i32, z: i32, density: f32) -> Option<i32> {
    let aq = &mut *(AQ_CUR as *mut Aq);
    aq.compute_substance(x, y, z, density)
}

// ---------------------------------------------------------------------------
// setup / chunk entry
// ---------------------------------------------------------------------------

/// Save the d263 table pointers the JS terrain bridge just installed. The
/// structure stage's biome checks use the same tables, so they restore this
/// set before every climate query (a density-volume call may have switched
/// the shared globals to its own slot in between).
#[no_mangle]
pub extern "C" fn terrain26_save_tables() -> i32 {
    unsafe {
        D263_TABLES = d263::save_tables();
        D263_HAVE = true;
    }
    0
}

#[no_mangle]
pub extern "C" fn terrain26_version() -> i32 {
    1
}

/// Parse the terrain table file and store the table pointers.
/// Returns 0 on success, negative on a bad file.
#[no_mangle]
pub extern "C" fn terrain26_setup(
    bin: i32,
    bin_len: i32,
    roots: i32,
    nroots: i32,
    seeds: i32,
    sint: i32,
    bounds: i32,
    offs: i32,
    min_y: i32,
    height: i32,
    sea: i32,
    grids: i32,
    dens: i32,
    out_blocks: i32,
    out_biomes: i32,
) -> i32 {
    unsafe {
        let p = as_ptr(bin);
        let len = bin_len as usize;
        if len < 40 {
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
        // scalars
        STONE = ld_i32(sp);
        WATER = ld_i32(sp + 4);
        LAVA = ld_i32(sp + 8);
        BEDROCK = ld_i32(sp + 12);
        GRASS = ld_i32(sp + 16);
        MYCELIUM = ld_i32(sp + 20);
        DIRT = ld_i32(sp + 24);
        NAIR = ld_i32(sp + 28);
        let mut i = 0;
        while i < NAIR && i < 4 {
            AIRS[i as usize] = ld_i32(sp + 32 + (i as usize) * 4);
            i += 1;
        }
        {
            let mut wi = 0;
            while wi < AIRBITS_N {
                AIR_BITS[wi] = 0;
                wi += 1;
            }
            let mut ai = 0;
            while ai < NAIR && ai < 4 {
                let v = AIRS[ai as usize] as u32 as usize;
                if v < AIRBITS_N * 32 {
                    AIR_BITS[v >> 5] |= 1u32 << (v & 31);
                }
                ai += 1;
            }
        }
        ROOT_RULE = ld_i32(sp + 60);
        // material records
        MAT_N = ld_i32(q);
        q += 4;
        MAT = q;
        q += (MAT_N as usize) * 16 * 4;
        let npool = ld_i32(q);
        q += 4;
        POOL = q;
        q += (npool as usize) * 4;
        let nnames = ld_i32(q);
        q += 4;
        let mut k = 0;
        while k < nnames {
            let l = ld_i32(q) as usize;
            q += 4 + l;
            k += 1;
        }
        BIOME_ROW_N = ld_i32(q);
        q += 4;
        BIOME_IDS = q;
        q += (BIOME_ROW_N as usize) * 4;
        let ncarv = ld_i32(q);
        q += 4;
        CARV = q;
        q += (ncarv as usize) * 64 * 4;
        if q > p + len {
            return -5;
        }
        ROOTS = as_ptr(roots);
        NROOTS = nroots;
        SEEDS = as_ptr(seeds);
        SINT = as_ptr(sint);
        BOUNDS = as_ptr(bounds);
        OFFS = as_ptr(offs);
        MIN_Y = min_y;
        HEIGHT = height;
        SEA = sea;
        GRIDS = grids;
        DENS = as_ptr(dens);
        OUT_BLOCKS = as_ptr(out_blocks);
        OUT_BIOMES = as_ptr(out_biomes);
    }
    0
}

/// Noise biome at one quart position (BiomeSource.getNoiseBiome), used by the
/// structure stage's start checks.
pub(crate) unsafe fn biome_at_quart(qx: i32, qy: i32, qz: i32) -> i32 {
    if D263_HAVE {
        d263::restore_tables(D263_TABLES);
    }
    let wx = qx * 4;
    let wy = qy * 4;
    let wz = qz * 4;
    let mut cells = [0i32; 6];
    let mut rr = 0;
    while rr < 6 {
        d263::bump_epoch();
        let v = eval_root(R_CLIMATE0 + rr, wx as f64, wy as f64, wz as f64);
        cells[rr as usize] = (v as f64 * 10000.0).trunc() as i32;
        rr += 1;
    }
    let mut row = 0i32;
    let rc = d263::d263_biome(
        BOUNDS as i32, OFFS as i32, BIOME_ROW_N, cells.as_ptr() as i32,
        1, &mut row as *mut i32 as i32,
    );
    if rc != 0 || row < 0 || row >= BIOME_ROW_N {
        return 0;
    }
    ld_i32(at(BIOME_IDS, (row as usize) * 4))
}

/// Build the block and biome volume of one chunk. Returns 0 on success.
#[no_mangle]
pub extern "C" fn terrain26_chunk(seed_lo: i32, seed_hi: i32, cx: i32, cz: i32) -> i32 {
    unsafe {
        D263_TABLES = d263::save_tables();
        D263_HAVE = true;
        let height = HEIGHT;
        if height > 512 {
            return -1;
        }
        CX = cx;
        CZ = cz;
        let seed = (((seed_hi as u32 as u64) << 32) | (seed_lo as u32 as u64)) as i64;

        // 1. density volume (the d263 core fills the interpolation grids too).
        let rc = d263::d263_chunk(
            ld_i32(at(ROOTS, (R_FINAL as usize) * 4)),
            cx, cz, MIN_Y, height, DENS as i32, GRIDS,
        );
        if rc != 0 {
            return rc;
        }

        // 2. biomes: six climate roots on the 4 x height/4 x 4 quart cells.
        let quart_h = height >> 2;
        let ncells = quart_h * 16;
        let mut ci = 0;
        let mut i = 0;
        while i < ncells {
            let sy = i / 64;
            let r = i % 64;
            let qy = r / 16;
            let r2 = r % 16;
            let qz = r2 / 4;
            let qx = r2 % 4;
            let wx = cx * 16 + qx * 4;
            let wy = MIN_Y + sy * 16 + qy * 4;
            let wz = cz * 16 + qz * 4;
            let mut rr = 0;
            while rr < 6 {
                d263::bump_epoch();
                let v = eval_root(R_CLIMATE0 + rr, wx as f64, wy as f64, wz as f64);
                CELLS[(ci + rr as usize) as usize] =
                    (v as f64 * 10000.0).trunc() as i32;
                rr += 1;
            }
            ci += 6;
            i += 1;
        }
        let brc = d263::d263_biome(
            BOUNDS as i32, OFFS as i32, BIOME_ROW_N, CELLS.as_ptr() as i32,
            ncells, ROWS.as_ptr() as i32,
        );
        if brc != 0 {
            return brc;
        }
        i = 0;
        while i < ncells {
            let row = ROWS[i as usize];
            let id = if row >= 0 && row < BIOME_ROW_N {
                ld_i32(at(BIOME_IDS, (row as usize) * 4))
            } else {
                0
            };
            st_u8(at(OUT_BIOMES, i as usize), id as u8);
            i += 1;
        }

        // 3. aquifer + density + material columns.
        let mut aq = match new_aquifer(cx, cz) {
            Some(a) => a,
            None => return -2,
        };
        AQ_CUR = &mut aq as *mut Aq as usize;
        // Column tops are a per-chunk map in the JS path (a fresh Map each
        // chunk); unprocessed neighbours read 0. Clear them here.
        let mut ti = 0;
        while ti < 256 {
            TOPS[ti] = 0;
            ti += 1;
        }
        let mut lz = 0;
        while lz < 16 {
            let mut lx = 0;
            while lx < 16 {
                let x = cx * 16 + lx;
                let z = cz * 16 + lz;
                let vbase = (lx | (lz << 4)) as usize;
                let mut iy = 0;
                while iy < height {
                    let d = ld_f32(at(DENS, ((vbase | ((iy as usize) << 8)) << 2)));
                    let y = MIN_Y + iy;
                    let fluid = aq.compute_substance(x, y, z, d);
                    COL[iy as usize] = match fluid {
                        Some(s) => s,
                        None => STONE,
                    };
                    iy += 1;
                }
                let mut top = height - 1;
                while top >= 0 && is_air(COL[top as usize]) {
                    top -= 1;
                }
                TOPS[(lz * 16 + lx) as usize] = top;
                {
                    apply_column(x, z, height, top);
                }
                let mut iy = 0;
                while iy < height {
                    st_u16(
                        at(OUT_BLOCKS, ((lx + (lz << 4) + (iy << 8)) as usize) * 2),
                        COL[iy as usize] as u16,
                    );
                    iy += 1;
                }
                lx += 1;
            }
            lz += 1;
        }

        // 4. caves and canyons.
        let mut has = false;
        let mut ci = 0;
        while ci < 3 {
            if ld_i32(at(CARV, (ci as usize) * 64 * 4)) != 0 {
                has = true;
            }
            ci += 1;
        }
        if has {
            carve_chunk(seed, cx, cz);
            apply_carving_mask(height);
        }
    }
    0
}
