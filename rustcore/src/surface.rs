// surface.rs — 26.3 surface/material-rule pass in Rust (surface26_*).
//
// Standalone port of the JS MaterialContext263 pass
// (app/js/local/vanilla26/material263.js) and of the material part of
// terrain.rs. It reads the same compiled terrain table file
// (app/data/mc263-terrain.bin, magic "T263") that terrain.rs parses:
//   * scalars: stone/water/lava/bedrock/grass/mycelium/dirt, nAir + air ids,
//     and the root material-rule record index at scalar 15,
//   * material rule/condition records + pool,
//   * random-name list (the seed table passed to setup holds one 16-byte
//     positional-random factory seed per name, same layout as terrain.rs).
//
// Root slots come from the compiled overworld plan passed by the caller:
//   0 final_density, 7 preliminary_surface_level, 14 surface noise,
//   15 surface_secondary noise; noise_threshold and ore_vein records carry
//   their own root indexes into that same root list.
//
// All noise samples go through the shared d263 op interpreter; the caller
// installs d263 tables with api.d263Setup before calling any surface26_* export.
//
// Exports:
//   surface26_version() -> i32
//   surface26_setup(bin, bin_len, roots, nroots, seeds, min_y, height, sea)
//       -> i32 (0 ok, negative on a bad table)
//   surface26_apply(cx, cz, blocks, biomes) -> i32
//       blocks: u16[16 * height * 16] (lx + lz*16 + iy*256), modified in place
//       biomes: u8[(height >> 4) * 64] (4x4x4 biome grid, registry ids)
//       returns changed-block count (>= 0), negative on error
//   surface26_top_material(x, y, z, under_fluid, cx, cz, blocks, biomes) -> i32
//       MaterialSystem.topMaterial: returns the block state id, or -1 when no
//       rule matches (same context as applyCarvingMask263.topMaterialAt).
//
// No allocator and no std heap: everything is static workspace or caller memory.
#![allow(static_mut_refs)]
#![allow(dead_code)]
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
// positional random (xoroshiro128++, Mth.getSeed)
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
    fn next_bits(&mut self, bits: u32) -> u64 {
        self.next_long() >> (64 - bits)
    }
    #[inline(always)]
    fn next_float(&mut self) -> f64 {
        (self.next_bits(24) as f64) * 5.960464477539063e-8
    }
    #[inline(always)]
    fn next_double(&mut self) -> f64 {
        (self.next_bits(53) as f64) * 1.1102230246251565e-16
    }
}

/// Java Mth.getSeed for a block position.
#[inline(always)]
fn mth_seed(x: i32, y: i32, z: i32) -> i64 {
    let l = ((x.wrapping_mul(3129871)) as i64)
        ^ ((z as i64).wrapping_mul(116129781))
        ^ (y as i64);
    let square = l.wrapping_mul(l);
    square
        .wrapping_mul(42317861)
        .wrapping_add(l.wrapping_mul(11))
        .wrapping_shr(16)
}

// ---------------------------------------------------------------------------
// table pointers (filled by surface26_setup)
// ---------------------------------------------------------------------------

static mut MAT: usize = 0; // i32 records, 16 each
static mut MAT_N: i32 = 0;
static mut POOL: usize = 0;
static mut ROOTS: usize = 0;
static mut NROOTS: i32 = 0;
static mut SEEDS: usize = 0;
static mut MIN_Y: i32 = 0;
static mut HEIGHT: i32 = 0;
static mut SEA: i32 = 0;
static mut ROOT_RULE: i32 = 0;
static mut READY: bool = false;

// Scalars from the compiled terrain table.
static mut STONE: i32 = 1;
static mut WATER: i32 = 89;
static mut LAVA: i32 = 105;
static mut BEDROCK: i32 = 88;
static mut GRASS: i32 = 8;
static mut MYCELIUM: i32 = 10652;
static mut DIRT: i32 = 10;
static mut AIRS: [i32; 4] = [0; 4];
static mut NAIR: i32 = 1;

// Per-chunk caller pointers.
static mut BLOCKS: usize = 0;
static mut BIOMES: usize = 0;

// Fixed root slots in the compiled overworld root list (build-terrain-tables.mjs).
const R_PRELIM: i32 = 7;
const R_NOISE_SURFACE: i32 = 14;
const R_NOISE_SECONDARY: i32 = 15;
// Fixed slots in the random-name table (build-terrain-tables.mjs writes them).
const NAME_ORE: i32 = 0;
const NAME_SURFACE: i32 = 1;

// Workspace for the material column walk (height <= 512).
const MAX_HEIGHT: i32 = 512;
static mut COL: [i32; MAX_HEIGHT as usize] = [0; MAX_HEIGHT as usize];
static mut RUN_BELOW: [i32; MAX_HEIGHT as usize] = [0; MAX_HEIGHT as usize];
static mut TOPS: [i32; 256] = [0; 256];

#[inline(always)]
unsafe fn eval_root(role: i32, x: f64, y: f64, z: f64) -> f32 {
    if role < 0 || role >= NROOTS {
        return 0.0;
    }
    let op = ld_i32(at(ROOTS, (role as usize) * 4));
    d263::eval_op(op, x, y, z)
}

#[inline(always)]
unsafe fn is_air(state: i32) -> bool {
    let n = if NAIR > 4 { 4 } else { NAIR };
    let mut i = 0;
    while i < n {
        if AIRS[i as usize] == state {
            return true;
        }
        i += 1;
    }
    false
}

// ---------------------------------------------------------------------------
// material rule records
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

#[inline(always)]
unsafe fn xoro_at(name: i32, x: i32, y: i32, z: i32) -> Xoro {
    let base = at(SEEDS, (name as usize) * 16);
    let lo = (ld_i32(base) as u32 as u64)
        | ((ld_i32(at(base, 4)) as u32 as u64) << 32);
    let hi = (ld_i32(at(base, 8)) as u32 as u64)
        | ((ld_i32(at(base, 12)) as u32 as u64) << 32);
    Xoro::new((mth_seed(x, y, z) as u64) ^ lo, hi)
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
            // stone_depth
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
            // water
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
            // y_above
            let add = rec_field(idx, 1) != 0;
            let mode = rec_field(idx, 2);
            let val = rec_field(idx, 3);
            let mult = rec_field(idx, 4);
            let anchor = anchor(mode, val, 0);
            let a = if add { rc.stone_above } else { 0 };
            rc.y + a >= anchor + rc.surface_depth * mult
        }
        70 => {
            // vertical_gradient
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
            // noise_threshold
            let root = rec_field(idx, 1);
            let is3d = rec_field(idx, 2) != 0;
            let min = ld_f32(at(MAT, (idx as usize) * 64 + 12));
            let max = ld_f32(at(MAT, (idx as usize) * 64 + 16));
            if root < 0 || root >= NROOTS {
                return false;
            }
            let op = ld_i32(at(ROOTS, (root as usize) * 4));
            d263::bump_epoch();
            let v = if is3d {
                d263::eval_op(op, rc.x as f64, rc.y as f64, rc.z as f64)
            } else {
                d263::eval_op(op, rc.x as f64, 0.0, rc.z as f64)
            };
            v >= min && v <= max
        }
        72 => rc.y >= rc.min_surface, // above_preliminary_surface
        73 => rc.surface_depth <= 0,  // hole
        74 => rc.grad_x <= -4 || rc.grad_z >= 4, // steep
        _ => false,
    }
}

/// Evaluate one material rule record. -1 means "no result".
unsafe fn rule_eval(idx: i32, rc: &RC) -> i32 {
    let kind = rec_field(idx, 0);
    match kind {
        0 => -1,
        1 => {
            // sequence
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
            // condition
            if cond_eval(rec_field(idx, 1), rc) {
                rule_eval(rec_field(idx, 2), rc)
            } else {
                -1
            }
        }
        3 => rec_field(idx, 1), // block
        4 => ore_vein(idx, rc),
        6 => {
            // condition as rule -> 1 when true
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
    d263::bump_epoch();
    let d = eval_root(d_root, rc.x as f64, rc.y as f64, rc.z as f64);
    if d <= 0.0 {
        return -1;
    }
    let mut rng = xoro_at(NAME_ORE, rc.x, rc.y, rc.z);
    if rng.next_float() > d as f64 {
        return -1;
    }
    d263::bump_epoch();
    let rich = eval_root(r_root, rc.x as f64, rc.y as f64, rc.z as f64);
    if rng.next_float() < rich as f64 {
        d263::bump_epoch();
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

// ---------------------------------------------------------------------------
// world queries (same as MaterialContext263)
// ---------------------------------------------------------------------------

#[inline(always)]
unsafe fn col_top(lx: i32, lz: i32) -> i32 {
    TOPS[(lz * 16 + lx) as usize]
}

unsafe fn biome_at(x: i32, y: i32, z: i32) -> i32 {
    // Same indexing as generator263.biomeAt / terrain.rs; JS returns 0 for an
    // index outside the chunk's biome array (?? 0), so guard the bounds too.
    let sy = fldiv(y - MIN_Y, 16).max(0).min((HEIGHT >> 4) - 1);
    let qy = (y - MIN_Y - sy * 16) >> 2;
    let qx = (x & 15) >> 2;
    let qz = (z & 15) >> 2;
    let idx = ((sy * 4 + qy) * 16 + qz * 4 + qx) as i64;
    let n = ((HEIGHT >> 4) as i64) * 64;
    if idx < 0 || idx >= n {
        return 0;
    }
    ld_u8(at(BIOMES, idx as usize)) as i32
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

/// Top-down material walk over the current COL buffer (JS applyColumn).
unsafe fn apply_column(x: i32, z: i32, height: i32) {
    let surface_depth = surface_depth_at(x, z);
    let secondary = surface_secondary_at(x, z);
    let min_surface = min_surface_at(x, z, surface_depth);
    let mut top = height - 1;
    while top >= 0 && is_air(COL[top as usize]) {
        top -= 1;
    }
    let biome = biome_at(x, MIN_Y + top + 1, z);
    let lx = x & 15;
    let lz = z & 15;
    // JS computes gradientX from (lx+1) clamped to 15, (lx-1) clamped to 0.
    let grad_x = col_top((lx + 1).min(15), lz) - col_top((lx - 1).max(0), lz);
    let grad_z = col_top(lx, (lz + 1).min(15)) - col_top(lx, (lz - 1).max(0));

    let mut i = 0;
    while i < height {
        let prev = if i > 0 { COL[(i - 1) as usize] } else { 0 };
        RUN_BELOW[i as usize] = if i > 0 && !is_air(prev) && prev != WATER && prev != LAVA {
            RUN_BELOW[(i - 1) as usize] + 1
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
        let stone_below = 1 + RUN_BELOW[i as usize];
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

/// First free y above the column in the supplied block volume (JS topAt).
unsafe fn top_at(height: i32, lx: i32, lz: i32) -> i32 {
    let base = (lx + lz * 16) as usize;
    let mut i = height - 1;
    while i >= 0 {
        if ld_u16(at(BLOCKS, (base + ((i as usize) << 8)) * 2)) != 0 {
            return MIN_Y + i + 1;
        }
        i -= 1;
    }
    MIN_Y
}

// ---------------------------------------------------------------------------
// exports
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn surface26_version() -> i32 {
    1
}

/// Parse the terrain table file and store table/pointer setup.
/// Returns 0 on success, negative on a bad table.
#[no_mangle]
pub extern "C" fn surface26_setup(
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
        READY = false;
        let p = as_ptr(bin);
        let len = bin_len as usize;
        if len < 40 {
            return -1;
        }
        if ld_u8(p) != b'T'
            || ld_u8(p + 1) != b'2'
            || ld_u8(p + 2) != b'6'
            || ld_u8(p + 3) != b'3'
        {
            return -2;
        }
        if ld_i32(p + 4) != 1 {
            return -3;
        }
        if height <= 0 || height > MAX_HEIGHT || nroots < 16 {
            return -6;
        }
        let nscalars = ld_i32(p + 8);
        if nscalars < 16 {
            return -4;
        }
        let sp = p + 12;
        let end = p + len;
        let mut q = sp + (nscalars as usize) * 4;
        if q > end {
            return -4;
        }
        // scalars: same layout as tools/build-terrain-tables.mjs / terrain.rs.
        STONE = ld_i32(sp);
        WATER = ld_i32(sp + 4);
        LAVA = ld_i32(sp + 8);
        BEDROCK = ld_i32(sp + 12);
        GRASS = ld_i32(sp + 16);
        MYCELIUM = ld_i32(sp + 20);
        DIRT = ld_i32(sp + 24);
        let nair = ld_i32(sp + 28);
        NAIR = if nair < 0 { 0 } else if nair > 4 { 4 } else { nair };
        let mut i = 0;
        while i < NAIR {
            AIRS[i as usize] = ld_i32(sp + 32 + (i as usize) * 4);
            i += 1;
        }
        ROOT_RULE = ld_i32(sp + 60);

        // material records
        if q + 4 > end {
            return -4;
        }
        let mat_n = ld_i32(q);
        q += 4;
        if mat_n < 0 || q + (mat_n as usize) * 64 > end {
            return -4;
        }
        MAT_N = mat_n;
        MAT = q;
        q += (mat_n as usize) * 64;
        // pool
        if q + 4 > end {
            return -4;
        }
        let npool = ld_i32(q);
        q += 4;
        if npool < 0 || q + (npool as usize) * 4 > end {
            return -4;
        }
        POOL = q;
        q += (npool as usize) * 4;
        // random-name strings
        if q + 4 > end {
            return -4;
        }
        let nnames = ld_i32(q);
        q += 4;
        if nnames < 0 {
            return -4;
        }
        let mut k = 0;
        while k < nnames {
            if q + 4 > end {
                return -4;
            }
            let l = ld_i32(q);
            q += 4;
            if l < 0 || q + (l as usize) > end {
                return -4;
            }
            q += l as usize;
            k += 1;
        }
        // biome row -> biome id table
        if q + 4 > end {
            return -4;
        }
        let nbiome = ld_i32(q);
        q += 4;
        if nbiome < 0 || q + (nbiome as usize) * 4 > end {
            return -4;
        }
        q += (nbiome as usize) * 4;
        // carver configs (parsed for layout validation only)
        if q + 4 > end {
            return -4;
        }
        let ncarv = ld_i32(q);
        q += 4;
        if ncarv < 0 || q + (ncarv as usize) * 256 > end {
            return -4;
        }

        ROOTS = as_ptr(roots);
        NROOTS = nroots;
        SEEDS = as_ptr(seeds);
        MIN_Y = min_y;
        HEIGHT = height;
        SEA = sea;
        BLOCKS = 0;
        BIOMES = 0;
        let mut t = 0;
        while t < 256 {
            TOPS[t] = 0;
            t += 1;
        }
        READY = true;
        0
    }
}

/// Apply the overworld material rule to one chunk's base block volume in place.
#[no_mangle]
pub extern "C" fn surface26_apply(cx: i32, cz: i32, blocks: i32, biomes: i32) -> i32 {
    unsafe {
        if !READY {
            return -1;
        }
        let height = HEIGHT;
        if height <= 0 || height > MAX_HEIGHT {
            return -1;
        }
        BLOCKS = as_ptr(blocks);
        BIOMES = as_ptr(biomes);
        let mut t = 0;
        while t < 256 {
            TOPS[t] = 0;
            t += 1;
        }
        let mut changed = 0i32;
        let mut lz = 0;
        while lz < 16 {
            let mut lx = 0;
            while lx < 16 {
                let x = cx * 16 + lx;
                let z = cz * 16 + lz;
                let base = (lx + lz * 16) as usize;
                let mut i = 0;
                while i < height {
                    COL[i as usize] =
                        ld_u16(at(BLOCKS, (base + ((i as usize) << 8)) * 2)) as i32;
                    i += 1;
                }
                // JS generator sets topMap before calling applyColumn.
                let mut top = height - 1;
                while top >= 0 && is_air(COL[top as usize]) {
                    top -= 1;
                }
                TOPS[(lz * 16 + lx) as usize] = top;
                apply_column(x, z, height);
                i = 0;
                while i < height {
                    let off = base + ((i as usize) << 8);
                    let p = at(BLOCKS, off * 2);
                    let old = ld_u16(p) as i32;
                    let new = COL[i as usize];
                    if old != new {
                        st_u16(p, new as u16);
                        changed += 1;
                    }
                    i += 1;
                }
                lx += 1;
            }
            lz += 1;
        }
        changed
    }
}

/// MaterialSystem.topMaterial: evaluate the surface rule at one position with
/// the carving context (stoneDepthAbove/Below = 1, waterHeight = y+1 only
/// under fluid, minSurface = y, gradients from the live block volume).
#[no_mangle]
pub extern "C" fn surface26_top_material(
    x: i32,
    y: i32,
    z: i32,
    under_fluid: i32,
    cx: i32,
    cz: i32,
    blocks: i32,
    biomes: i32,
) -> i32 {
    unsafe {
        if !READY {
            return -1;
        }
        let height = HEIGHT;
        if height <= 0 || height > MAX_HEIGHT {
            return -1;
        }
        let _ = (cx, cz);
        BLOCKS = as_ptr(blocks);
        BIOMES = as_ptr(biomes);
        let lx = x & 15;
        let lz = z & 15;
        let surface_depth = surface_depth_at(x, z);
        let secondary = surface_secondary_at(x, z);
        let rc = RC {
            x,
            y,
            z,
            biome: biome_at(x, y, z),
            surface_depth,
            secondary,
            min_surface: y,
            water_height: if under_fluid != 0 { y + 1 } else { INT_MIN },
            stone_above: 1,
            stone_below: 1,
            grad_x: top_at(height, (lx + 1).min(15), lz)
                - top_at(height, (lx - 1).max(0), lz),
            grad_z: top_at(height, lx, (lz + 1).min(15))
                - top_at(height, lx, (lz - 1).max(0)),
        };
        rule_eval(ROOT_RULE, &rc)
    }
}
