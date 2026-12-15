// features.rs — 26.3 decoration stage in Rust: placement modifiers, ores and
// vegetal features (patches, simple blocks, columns, multiface growth, vines,
// disks, springs, underwater magma, selectors).
//
// Line-for-line port of our own JS feature path
// (app/js/local/vanilla26/features263.js). The data that drives it is compiled
// once by tools/build-feature-tables.mjs into app/data/mc263-features.bin;
// this module parses that file at start-up (`features26_setup`) and evaluates
// it per placed feature (`features26_chunk`).
//
// The block volume is the 3x3 chunk neighbourhood the JS decoration world
// holds, mirrored in core memory by the JS bridge (features-wasm263.js). The
// bridge copies only the chunks that changed since the last call, so there is
// no per-chunk volume copy. Features that are not ported (trees, lakes, ...)
// stay entirely on the JS path: the JS driver asks the table first.
//
// Nothing here is Mojang code; the tables are the datapack's own registry
// data, re-encoded as integers.
#![allow(static_mut_refs)]
#![allow(clippy::too_many_arguments)]

use crate::d263;
use crate::terrain;

#[inline(always)]
unsafe fn ld_i32(p: usize) -> i32 {
    core::ptr::read_unaligned(p as *const i32)
}
#[inline(always)]
unsafe fn ld_u32(p: usize) -> u32 {
    core::ptr::read_unaligned(p as *const u32)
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
unsafe fn ld_f64(p: usize) -> f64 {
    core::ptr::read_unaligned(p as *const f64)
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
fn as_ptr(p: i32) -> usize {
    (p as u32) as usize
}
#[inline(always)]
fn at(base: usize, off: usize) -> usize {
    base.wrapping_add(off)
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
// table limits
// ---------------------------------------------------------------------------
const MAX_NODES: usize = 8192;
const MAX_DOUBLES: usize = 4096;
const MAX_INTS: usize = 65536;
const MAX_PLACED: usize = 2048;
const MAX_STRINGS: usize = 4096;
const MAX_BIOMES: usize = 256;
const MAX_BIOME_WORDS: usize = 64;

#[derive(Clone, Copy)]
struct PlacedEntry {
    feature: i32,
    mod_off: i32,
    mod_count: i32,
    flags: i32,
}

static mut T_NODES: usize = 0;
static mut T_DOUBLES: usize = 0;
static mut T_INTS: usize = 0;
static mut T_PLACED: usize = 0;
static mut T_STATE_FLAGS: usize = 0;
static mut T_HM_FLAGS: usize = 0;
static mut T_TAG_MASK: usize = 0;
static mut T_TAG_WORDS: i32 = 0;
static mut T_TAG_N: i32 = 0;
static mut T_TAG_NAMES: usize = 0;
static mut T_STATE_BLOCK: usize = 0;
static mut T_BLOCKS: usize = 0; // block schema records, 6 x u32 each
static mut T_PROPS: usize = 0; // 4 x u32 each
static mut T_PROP_VALUES: usize = 0;
static mut T_BLOCK_N: i32 = 0;
static mut T_NSTATES: i32 = 0;
static mut T_BIOME_ROWS: usize = 0;
static mut T_BIOME_ROW_IDS: usize = 0;
static mut T_NBIOME_WORDS: i32 = 0;
static mut T_NBIOME_ROW_IDS: i32 = 0;
static mut T_PLACED_ARR: [PlacedEntry; MAX_PLACED] = [PlacedEntry { feature: -1, mod_off: 0, mod_count: 0, flags: 0 }; MAX_PLACED];

static mut SCALARS: [i32; 16] = [0; 16];
static mut STR_OFF: [usize; MAX_STRINGS] = [0; MAX_STRINGS];
static mut STR_LEN: [u32; MAX_STRINGS] = [0; MAX_STRINGS];
static mut NSTR: usize = 0;

// scalar slots (same order as tools/build-feature-tables.mjs)
const SC_MIN_Y: usize = 0;
const SC_HEIGHT: usize = 1;
const SC_SEA: usize = 2;
const SC_AIR: usize = 3;
const SC_WATER: usize = 4;
const SC_LAVA: usize = 5;
const SC_CAVE_AIR: usize = 6;
const SC_ICE: usize = 7;
const SC_MAGMA: usize = 8;
const SC_STONE: usize = 9;
const SC_BEDROCK: usize = 10;

// fixed tag slots
const TAG_SUPPORTS_VEG: i32 = 0;
const TAG_SUPPORTS_MANGROVE: i32 = 1;
const TAG_DIRT: i32 = 2;
const TAG_SAND: i32 = 3;
const TAG_SUPPORTS_SMALL_DRIPLEAF: i32 = 4;
const TAG_MOTION: i32 = 5;
const TAG_MOTION_NO_LEAVES: i32 = 6;
const TAG_AIR: i32 = 7;

// block / property name slots resolved at setup
static mut NM_AIR: i32 = -1;
static mut NM_SEAGRASS: i32 = -1;
static mut NM_TALL_SEAGRASS: i32 = -1;
static mut NM_MOSS_CARPET: i32 = -1;
static mut NM_PALE_MOSS_CARPET: i32 = -1;
static mut NM_SMALL_DRIPLEAF: i32 = -1;
static mut NM_SHORT_GRASS: i32 = -1;
static mut NM_TALL_GRASS: i32 = -1;
static mut NM_FERN: i32 = -1;
static mut NM_LARGE_FERN: i32 = -1;
static mut NM_AZALEA: i32 = -1;
static mut NM_FLOWERING_AZALEA: i32 = -1;
static mut NM_BUSH: i32 = -1;
static mut NM_FIREFLY_BUSH: i32 = -1;
static mut NM_DANDELION: i32 = -1;
static mut NM_POPPY: i32 = -1;
static mut NM_BLUE_ORCHID: i32 = -1;
static mut NM_ALLIUM: i32 = -1;
static mut NM_AZURE_BLUET: i32 = -1;
static mut NM_RED_TULIP: i32 = -1;
static mut NM_ORANGE_TULIP: i32 = -1;
static mut NM_WHITE_TULIP: i32 = -1;
static mut NM_PINK_TULIP: i32 = -1;
static mut NM_OXEYE_DAISY: i32 = -1;
static mut NM_CORNFLOWER: i32 = -1;
static mut NM_LILY: i32 = -1;
static mut NM_WITHER_ROSE: i32 = -1;
static mut NM_TORCHFLOWER: i32 = -1;
static mut NM_OPEN_EYEBLOSSOM: i32 = -1;
static mut NM_CLOSED_EYEBLOSSOM: i32 = -1;
static mut NM_BROWN_MUSHROOM: i32 = -1;
static mut NM_RED_MUSHROOM: i32 = -1;
static mut NM_MANGROVE_PROPAGULE: i32 = -1;
static mut NM_SUGAR_CANE: i32 = -1;
static mut NM_FROSTED_ICE: i32 = -1;
static mut NM_WATER: i32 = -1;
static mut NM_VINE: i32 = -1;
static mut DOUBLE_PLANTS: [i32; 12] = [-1; 12];
static mut NM_WATERLOGGED: i32 = -1;
static mut NM_UP: i32 = -1;
static mut NM_DOWN: i32 = -1;
static mut NM_NORTH: i32 = -1;
static mut NM_SOUTH: i32 = -1;
static mut NM_WEST: i32 = -1;
static mut NM_EAST: i32 = -1;
static mut NM_HALF: i32 = -1;
static mut NM_TRUE: i32 = -1;
static mut NM_FALSE: i32 = -1;
static mut NM_UPPER: i32 = -1;

// ---------------------------------------------------------------------------
// random: WorldgenRandom263 (Xoroshiro128++), matching random.js exactly
// ---------------------------------------------------------------------------
#[derive(Clone, Copy)]
struct FRng {
    s0: u64,
    s1: u64,
}

#[inline(always)]
fn mix_stafford13(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
    z ^ (z >> 31)
}

impl FRng {
    fn seeded(seed: u64) -> FRng {
        let low = seed ^ 0x6A09E667F3BCC909;
        let high = low.wrapping_add(0x9E3779B97F4A7C15);
        let lo = mix_stafford13(low);
        let hi = mix_stafford13(high);
        if lo == 0 && hi == 0 {
            FRng { s0: 0x9E3779B97F4A7C15, s1: 0x6A09E667F3BCC909 }
        } else {
            FRng { s0: lo, s1: hi }
        }
    }
    #[inline(always)]
    fn next_long(&mut self) -> u64 {
        let s0 = self.s0;
        let s1 = self.s1;
        let sum = s0.wrapping_add(s1);
        let res = sum.rotate_left(17).wrapping_add(s0);
        let t = s1 ^ s0;
        self.s0 = s0.rotate_left(49) ^ t ^ (t << 21);
        self.s1 = t.rotate_left(28);
        res
    }
    #[inline(always)]
    fn next(&mut self, bits: u32) -> i32 {
        let r = self.next_long();
        let hi = (r >> 32) as u32;
        if bits == 32 {
            hi as i32
        } else if bits == 0 {
            0
        } else {
            (hi >> (32 - bits)) as i32
        }
    }
    #[inline(always)]
    fn next_int_bound(&mut self, bound: i32) -> i32 {
        if bound <= 0 {
            return 0;
        }
        if bound & (bound - 1) == 0 {
            let v = ((bound as u64) * (self.next(31) as u32 as u64)) >> 31;
            return v as i32;
        }
        // JS: rejection condition `sample - modulo + (bound - 1) < 0` never
        // holds in double math, so the first draw is always accepted.
        let sample = self.next(31);
        sample % bound
    }
    #[inline(always)]
    fn next_float(&mut self) -> f64 {
        (self.next(24) as f64) / 16777216.0
    }
    #[inline(always)]
    fn next_double(&mut self) -> f64 {
        let upper = self.next(26) as f64;
        let lower = self.next(27) as f64;
        (upper * 134217728.0 + lower) / 9007199254740992.0
    }
    #[inline(always)]
    fn next_bool(&mut self) -> bool {
        self.next(1) != 0
    }
}

static mut RNG: FRng = FRng { s0: 1, s1: 1 };

// java.util.Random: only the biome-info simplex noise needs it.
struct JRand {
    s: u64,
}
impl JRand {
    fn new(seed: u64) -> JRand {
        JRand { s: (seed ^ 0x5DEECE66D) & 0xFFFF_FFFF_FFFF }
    }
    fn next(&mut self, bits: u32) -> i32 {
        self.s = self.s.wrapping_mul(0x5DEECE66D).wrapping_add(0xB) & 0xFFFF_FFFF_FFFF;
        let sh = 48 - bits;
        let v = (self.s >> sh) as u32;
        if bits == 32 {
            v as i32
        } else {
            (v & ((1u32 << bits) - 1)) as i32
        }
    }
    fn next_int(&mut self, bound: i32) -> i32 {
        if bound <= 0 {
            return 0;
        }
        if bound & (bound - 1) == bound {
            return self.next(31) >> (31 - (31 - (bound as u32).leading_zeros() as i32));
        }
        loop {
            let bits = self.next(31);
            let val = bits % bound;
            if bits - val + (bound - 1) >= 0 {
                return val;
            }
        }
    }
    fn next_double(&mut self) -> f64 {
        ((self.next(26) as f64) * 134217728.0 + self.next(27) as f64) / 9007199254740992.0
    }
}

// ---- SimplexNoise263 (BIOME_INFO_NOISE from JavaRandom(2345)) -------------
const SIMPLEX_GRADIENT: [[f64; 3]; 16] = [
    [1.0, 1.0, 0.0], [-1.0, 1.0, 0.0], [1.0, -1.0, 0.0], [-1.0, -1.0, 0.0],
    [1.0, 0.0, 1.0], [-1.0, 0.0, 1.0], [1.0, 0.0, -1.0], [-1.0, 0.0, -1.0],
    [0.0, 1.0, 1.0], [0.0, -1.0, 1.0], [0.0, 1.0, -1.0], [0.0, -1.0, -1.0],
    [1.0, 1.0, 0.0], [0.0, -1.0, 1.0], [-1.0, 1.0, 0.0], [0.0, -1.0, -1.0],
];
static mut SIMPLEX_PERMS: [u8; 256] = [0; 256];
static mut SIMPLEX_READY: bool = false;

unsafe fn simplex_init() {
    if SIMPLEX_READY {
        return;
    }
    let mut r = JRand::new(2345);
    let _ = r.next_double();
    let _ = r.next_double();
    let _ = r.next_double();
    let mut i = 0;
    while i < 256 {
        SIMPLEX_PERMS[i] = i as u8;
        i += 1;
    }
    let mut i = 0;
    while i < 256 {
        let off = r.next_int((256 - i) as i32) as usize;
        let tmp = SIMPLEX_PERMS[i];
        SIMPLEX_PERMS[i] = SIMPLEX_PERMS[off + i];
        SIMPLEX_PERMS[off + i] = tmp;
        i += 1;
    }
    SIMPLEX_READY = true;
}

#[inline(always)]
unsafe fn simplex_permute(x: i32) -> i32 {
    (SIMPLEX_PERMS[(x & 0xFF) as usize] & 0xFF) as i32
}

unsafe fn simplex_get(xin0: f64, yin0: f64) -> f32 {
    simplex_init();
    let xin = xin0;
    let yin = yin0;
    let sqrt3 = 3.0f64.sqrt();
    let f2 = 0.5 * (sqrt3 - 1.0);
    let g2 = (3.0 - sqrt3) / 6.0;
    let s = (xin + yin) * f2;
    let i = (xin + s).floor() as i32;
    let j = (yin + s).floor() as i32;
    let t = ((i + j) as f64) * g2;
    let x0 = xin - (i as f64 - t);
    let y0 = yin - (j as f64 - t);
    let (i1, j1) = if x0 > y0 { (1, 0) } else { (0, 1) };
    let x1 = x0 - i1 as f64 + g2;
    let y1 = y0 - j1 as f64 + g2;
    let x2 = x0 - 1.0 + 2.0 * g2;
    let y2 = y0 - 1.0 + 2.0 * g2;
    let ii = i & 0xFF;
    let jj = j & 0xFF;
    let gi0 = (simplex_permute(ii + simplex_permute(jj)) % 12) as usize;
    let gi1 = (simplex_permute(ii + i1 + simplex_permute(jj + j1)) % 12) as usize;
    let gi2 = (simplex_permute(ii + 1 + simplex_permute(jj + 1)) % 12) as usize;
    let corner = |gi: usize, x: f64, y: f64| -> f64 {
        let mut t0 = 0.5 - x * x - y * y;
        if t0 < 0.0 {
            return 0.0;
        }
        t0 *= t0;
        let g = SIMPLEX_GRADIENT[gi];
        t0 * t0 * (g[0] * x + g[1] * y)
    };
    (70.0 * (corner(gi0, x0, y0) + corner(gi1, x1, y1) + corner(gi2, x2, y2))) as f32
}

// ---------------------------------------------------------------------------
// world: 5x5 chunk volume in core memory (features may read/write up to two
// chunks away from the decorated chunk: multiface growth searches 20 blocks)
// ---------------------------------------------------------------------------
const NCH: usize = 25;
// Per slot: 0 = unknown (the JS chunk map may still generate it on a read),
// 1 = loaded (volume data valid), 2 = confirmed absent (JS has no such chunk).
static mut SLOT_MODE: [u8; NCH] = [0; NCH];
// Bitmask of slots read while not loaded: the bridge loads them and retries.
static mut MISS_MASK: i32 = 0;

static mut W_BLOCKS: usize = 0;
static mut W_BIOMES: usize = 0;
static mut W_DIRTY: usize = 0;
static mut WRITES: i32 = 0; // accepted block writes since features26_begin (profiling)
static mut W_MIN_Y: i32 = -64;
static mut W_HEIGHT: i32 = 384;
static mut W_SEA: i32 = 63;
static mut W_CX: i32 = 0;
static mut W_CZ: i32 = 0;
static mut W_ZOOM_LO: i32 = 0;
static mut W_ZOOM_HI: i32 = 0;
static mut CUR_PLACED: i32 = 0;
// heightmaps: [chunk][type][column]
static mut HM_VALS: [u16; NCH * 6 * 256] = [0; NCH * 6 * 256];
static mut HM_OK: [u8; NCH * 6 * 256] = [0; NCH * 6 * 256];

#[inline(always)]
fn chunk_index(x: i32, z: i32) -> i32 {
    unsafe {
        let dx = (x >> 4) - W_CX;
        let dz = (z >> 4) - W_CZ;
        if dx < -2 || dx > 2 || dz < -2 || dz > 2 {
            return -1;
        }
        (dz + 2) * 5 + (dx + 2)
    }
}

#[inline(always)]
unsafe fn chunk_base(ci: i32) -> usize {
    W_BLOCKS + (ci as usize) * 16 * (W_HEIGHT as usize) * 16 * 2
}

#[inline(always)]
unsafe fn biome_base(ci: i32) -> usize {
    W_BIOMES + (ci as usize) * ((W_HEIGHT as usize) >> 4) * 64
}

#[inline(always)]
unsafe fn state_at(x: i32, y: i32, z: i32) -> i32 {
    if y < W_MIN_Y || y >= W_MIN_Y + W_HEIGHT {
        return 0;
    }
    let ci = chunk_index(x, z);
    if ci < 0 {
        return 0;
    }
    if SLOT_MODE[ci as usize] != 1 {
        if SLOT_MODE[ci as usize] == 0 {
            MISS_MASK |= 1 << ci;
        }
        return 0;
    }
    let idx = ((x & 15) + ((z & 15) << 4) + ((y - W_MIN_Y) << 8)) as usize;
    ld_u16(chunk_base(ci) + idx * 2) as i32
}

#[inline(always)]
unsafe fn in_world(x: i32, z: i32) -> bool {
    let ci = chunk_index(x, z);
    ci >= 0 && SLOT_MODE[ci as usize] == 1
}

#[inline(always)]
unsafe fn ensure_can_write(x: i32, y: i32, z: i32) -> bool {
    y >= W_MIN_Y && y < W_MIN_Y + W_HEIGHT && in_world(x, z)
}

unsafe fn set_state(x: i32, y: i32, z: i32, state: i32) -> bool {
    if !ensure_can_write(x, y, z) {
        return false;
    }
    let ci = chunk_index(x, z) as usize;
    let idx = ((x & 15) + ((z & 15) << 4) + ((y - W_MIN_Y) << 8)) as usize;
    st_u16(chunk_base(ci as i32) + idx * 2, state as u16);
    st_u8(W_DIRTY + ci, 1);
    WRITES += 1;
    let col = ((x & 15) | ((z & 15) << 4)) as usize;
    let mut ti = 2;
    while ti <= 5 {
        HM_OK[ci * 6 * 256 + ti * 256 + col] = 0;
        ti += 1;
    }
    true
}

#[inline(always)]
unsafe fn is_air(state: i32) -> bool {
    if state < 0 || state >= T_NSTATES {
        return true;
    }
    (ld_u8(T_STATE_FLAGS + state as usize) & 1) != 0
}
#[inline(always)]
unsafe fn is_solid(state: i32) -> bool {
    if state < 0 || state >= T_NSTATES {
        return false;
    }
    (ld_u8(T_STATE_FLAGS + state as usize) & 2) != 0
}
#[inline(always)]
unsafe fn blocks_motion(state: i32) -> bool {
    if state < 0 || state >= T_NSTATES {
        return false;
    }
    (ld_u8(T_STATE_FLAGS + state as usize) & 4) != 0
}
#[inline(always)]
unsafe fn fluid_of(state: i32) -> i32 {
    if state < 0 || state >= T_NSTATES {
        return 0;
    }
    let f = ld_u8(T_STATE_FLAGS + state as usize);
    if f & 8 != 0 {
        1
    } else if f & 16 != 0 {
        2
    } else {
        0
    }
}
#[inline(always)]
unsafe fn is_leaf(state: i32) -> bool {
    if state < 0 || state >= T_NSTATES {
        return false;
    }
    (ld_u8(T_STATE_FLAGS + state as usize) & 32) != 0
}

// ---- block schema ---------------------------------------------------------
#[inline(always)]
unsafe fn state_block(state: i32) -> i32 {
    ld_u16(T_STATE_BLOCK + (state as usize) * 2) as i32
}
#[inline(always)]
unsafe fn block_field(bid: i32, f: usize) -> i32 {
    ld_u32(T_BLOCKS + (bid as usize) * 24 + f * 4) as i32
}
#[inline(always)]
unsafe fn block_name(bid: i32) -> i32 {
    block_field(bid, 0)
}
#[inline(always)]
unsafe fn state_name(state: i32) -> i32 {
    block_name(state_block(state))
}
#[inline(always)]
unsafe fn prop_field(pi: usize, f: usize) -> i32 {
    ld_u32(T_PROPS + pi * 16 + f * 4) as i32
}
unsafe fn str_bytes(i: i32) -> &'static [u8] {
    if i < 0 || (i as usize) >= NSTR {
        return b"";
    }
    core::slice::from_raw_parts(STR_OFF[i as usize] as *const u8, STR_LEN[i as usize] as usize)
}
unsafe fn str_is(i: i32, s: &str) -> bool {
    str_bytes(i) == s.as_bytes()
}
unsafe fn find_str(s: &str) -> i32 {
    let mut i = 0;
    while i < NSTR {
        if str_bytes(i as i32) == s.as_bytes() {
            return i as i32;
        }
        i += 1;
    }
    -1
}
unsafe fn name_ends_with(name: i32, suffix: &str) -> bool {
    let b = str_bytes(name);
    let s = suffix.as_bytes();
    if b.len() < s.len() {
        return false;
    }
    &b[b.len() - s.len()..] == s
}
unsafe fn name_eq(name: i32, other: i32) -> bool {
    name == other
}
/// Index of a block name string in the block table, or -1.
unsafe fn str_len(i: i32) -> i32 { str_bytes(i).len() as i32 }
unsafe fn str_char(i: i32, k: i32) -> i32 { let b = str_bytes(i); if (k as usize) < b.len() { b[k as usize] as i32 } else { 0 } }

unsafe fn block_by_name(name_idx: i32) -> i32 {
    let mut i = 0;
    while i < T_BLOCK_N {
        if block_field(i, 0) == name_idx {
            return i;
        }
        i += 1;
    }
    -1
}

#[inline(always)]
unsafe fn state_tag(state: i32, tag: i32) -> bool {
    if state < 0 || state >= T_NSTATES || tag < 0 || T_TAG_WORDS <= 0 {
        return false;
    }
    let w = (tag >> 5) as usize;
    if w >= T_TAG_WORDS as usize {
        return false;
    }
    let m = ld_u32(T_TAG_MASK + (state as usize * T_TAG_WORDS as usize + w) * 4);
    (m & (1u32 << (tag & 31))) != 0
}

/// stateWith263(name, props) equivalent: build the cartesian state index.
/// `props` is a list of (propNameIdx, valueStrIdx) pairs.
unsafe fn state_with(name_idx: i32, props: &[(i32, i32)]) -> i32 {
    let bid = block_by_name(name_idx);
    if bid < 0 {
        return 0;
    }
    let min = block_field(bid, 1);
    let def = block_field(bid, 3);
    let np = block_field(bid, 4);
    let poff = block_field(bid, 5) as usize;
    if np <= 0 {
        return def;
    }
    let mut index = 0i32;
    let mut i = 0i32;
    while i < np {
        let pi = poff + i as usize;
        let pname = prop_field(pi, 0);
        let ptype = prop_field(pi, 1);
        let numv = prop_field(pi, 2);
        let voff = prop_field(pi, 3) as usize;
        let mut stride = 1i32;
        let mut j = i + 1;
        while j < np {
            stride *= prop_field(poff + j as usize, 2);
            j += 1;
        }
        // default value position (from the default state) and its string
        let def_idx = def - min;
        let def_pos = (def_idx / stride) % numv;
        let mut want: i32 = -1;
        let mut k = 0;
        while k < props.len() {
            if props[k].0 == pname {
                want = props[k].1;
                break;
            }
            k += 1;
        }
        let pos = if want >= 0 {
            if ptype == 0 {
                // bool: "true" -> 0, anything else -> 1
                if str_is(want, "true") || str_is(want, "True") { 0 } else { 1 }
            } else {
                let mut p = 0;
                let mut found = -1;
                while p < numv {
                    let vs = ld_u32(T_PROP_VALUES + (voff + p as usize) * 4) as i32;
                    if vs == want {
                        found = p;
                        break;
                    }
                    p += 1;
                }
                if found < 0 {
                    // bad value: keep the default position (JS throws here)
                    def_pos
                } else {
                    found
                }
            }
        } else {
            def_pos
        };
        index += pos * stride;
        i += 1;
    }
    min + index
}

/// withProperty263(state, prop, value): same block, one property changed.
unsafe fn state_with_prop(state: i32, prop_name: i32, value_str: i32) -> i32 {
    // withProperty263(state, prop, value): replace one property value, keep
    // the others as the concrete state carries them (not the block default).
    let bid = state_block(state);
    let min = block_field(bid, 1);
    let np = block_field(bid, 4);
    let poff = block_field(bid, 5) as usize;
    let index = state - min;
    let mut i = 0i32;
    while i < np {
        let pi = poff + i as usize;
        let pname = prop_field(pi, 0);
        let ptype = prop_field(pi, 1);
        let numv = prop_field(pi, 2);
        let voff = prop_field(pi, 3) as usize;
        let mut stride = 1i32;
        let mut j = i + 1;
        while j < np {
            stride *= prop_field(poff + j as usize, 2);
            j += 1;
        }
        let old_pos = (index / stride) % numv;
        if pname == prop_name {
            let new_pos = if ptype == 0 {
                if str_is(value_str, "true") { 0 } else { 1 }
            } else {
                let mut p = 0;
                let mut found = -1;
                while p < numv {
                    let vs = ld_u32(T_PROP_VALUES + (voff + p as usize) * 4) as i32;
                    if vs == value_str {
                        found = p;
                        break;
                    }
                    p += 1;
                }
                if found < 0 { old_pos } else { found }
            };
            return state - old_pos * stride + new_pos * stride;
        }
        i += 1;
    }
    state
}

/// Read one property value of a concrete state as a string index (-1 if absent).
unsafe fn state_prop_value(state: i32, prop_name: i32) -> i32 {
    let bid = state_block(state);
    let min = block_field(bid, 1);
    let np = block_field(bid, 4);
    let poff = block_field(bid, 5) as usize;
    let mut index = state - min;
    let mut i = 0i32;
    while i < np {
        let pi = poff + i as usize;
        let pname = prop_field(pi, 0);
        let ptype = prop_field(pi, 1);
        let numv = prop_field(pi, 2);
        let voff = prop_field(pi, 3) as usize;
        let mut stride = 1i32;
        let mut j = i + 1;
        while j < np {
            stride *= prop_field(poff + j as usize, 2);
            j += 1;
        }
        let pos = (index / stride) % numv;
        if pname == prop_name {
            if ptype == 0 {
                return if pos == 0 { NM_TRUE } else { NM_FALSE };
            }
            return ld_u32(T_PROP_VALUES + (voff + pos as usize) * 4) as i32;
        }
        index -= pos * stride;
        i += 1;
    }
    -1
}

unsafe fn block_has_prop(bid: i32, prop_name: i32) -> bool {
    let np = block_field(bid, 4);
    let poff = block_field(bid, 5) as usize;
    let mut i = 0i32;
    while i < np {
        if prop_field(poff + i as usize, 0) == prop_name {
            return true;
        }
        i += 1;
    }
    false
}

// ---- heightmap ------------------------------------------------------------
unsafe fn height_at(x: i32, z: i32, ty: i32) -> i32 {
    let ci = chunk_index(x, z);
    if ci < 0 {
        return W_MIN_Y;
    }
    if SLOT_MODE[ci as usize] != 1 {
        if SLOT_MODE[ci as usize] == 0 {
            MISS_MASK |= 1 << ci;
        }
        return W_MIN_Y;
    }
    let ti = ty as usize;
    let col = ((z & 15) << 4) | (x & 15);
    let slot = ci as usize * 6 * 256 + ti * 256 + col as usize;
    if HM_OK[slot] == 0 {
        let base = chunk_base(ci) + ((col as usize) * 2);
        let mut h = W_HEIGHT - 1;
        while h >= 0 {
            let s = ld_u16(base + (h as usize) * 256 * 2) as i32;
            let f = ld_u8(T_HM_FLAGS + s as usize);
            if (f >> ti) & 1 != 0 {
                HM_VALS[slot] = (h + 1) as u16;
                HM_OK[slot] = 1;
                return W_MIN_Y + h + 1;
            }
            h -= 1;
        }
        HM_VALS[slot] = 0;
        HM_OK[slot] = 1;
        return W_MIN_Y;
    }
    W_MIN_Y + HM_VALS[slot] as i32
}

// ---- biome ----------------------------------------------------------------
unsafe fn biome_id_at_quart(qx: i32, qy: i32, qz: i32) -> i32 {
    let cx = fldiv(qx, 4);
    let cz = fldiv(qz, 4);
    let ci = chunk_index(cx * 16, cz * 16);
    if ci < 0 {
        return 0;
    }
    if SLOT_MODE[ci as usize] != 1 {
        if SLOT_MODE[ci as usize] == 0 {
            MISS_MASK |= 1 << ci;
        }
        return 0;
    }
    let by = qy * 4;
    if by < W_MIN_Y || by >= W_MIN_Y + W_HEIGHT {
        return 0;
    }
    let sy = fldiv(by - W_MIN_Y, 16);
    let lx = qx & 3;
    let ly = ((by - W_MIN_Y) & 15) >> 2;
    let lz = qz & 3;
    let idx = (((sy * 4 + ly) * 4 + lz) * 4 + lx) as usize;
    ld_u8(biome_base(ci) + idx) as i32
}

unsafe fn biome_id_at_fuzzed(x: i32, y: i32, z: i32) -> i32 {
    let ax = x - 2;
    let ay = y - 2;
    let az = z - 2;
    let px = ax >> 2;
    let py = ay >> 2;
    let pz = az >> 2;
    let best_i = d263::d263_fuzz(W_ZOOM_LO, W_ZOOM_HI, x, y, z);
    let qx = if best_i & 4 == 0 { px } else { px + 1 };
    let qy = if best_i & 2 == 0 { py } else { py + 1 };
    let qz = if best_i & 1 == 0 { pz } else { pz + 1 };
    biome_id_at_quart(qx, qy, qz)
}

unsafe fn biome_has_feature(biome: i32, placed: i32) -> bool {
    if biome < 0 || biome >= T_NBIOME_ROW_IDS || placed < 0 {
        return false;
    }
    let row = ld_i32(T_BIOME_ROW_IDS + (biome as usize) * 4);
    if row < 0 {
        return false;
    }
    let w = (placed >> 5) as usize;
    if w >= T_NBIOME_WORDS as usize {
        return false;
    }
    let m = ld_u32(T_BIOME_ROWS + ((row as usize) * T_NBIOME_WORDS as usize + w) * 4);
    (m & (1u32 << (placed & 31))) != 0
}

// ---------------------------------------------------------------------------
// node access
// ---------------------------------------------------------------------------
#[inline(always)]
unsafe fn nf(node: i32, f: usize) -> i32 {
    ld_i32(T_NODES + ((node as usize) * 12 + f) * 4)
}
#[inline(always)]
unsafe fn node_kind(node: i32) -> i32 {
    nf(node, 0)
}
#[inline(always)]
unsafe fn int_at(off: i32, i: i32) -> i32 {
    ld_i32(T_INTS + ((off + i) as usize) * 4)
}
#[inline(always)]
unsafe fn dbl(i: i32) -> f64 {
    ld_f64(T_DOUBLES + (i as usize) * 8)
}

// node kinds (mirror tools/build-feature-tables.mjs)
const K_INT_CONST: i32 = 1;
const K_INT_UNIFORM: i32 = 2;
const K_INT_BIASED: i32 = 3;
const K_INT_VBIASED: i32 = 4;
const K_INT_TRAPEZOID: i32 = 5;
const K_INT_CLAMPED: i32 = 6;
const K_INT_WEIGHTED: i32 = 8;
const K_HEIGHT_CONST: i32 = 9;
const K_HEIGHT_UNIFORM: i32 = 10;
const K_HEIGHT_TRAPEZOID: i32 = 11;
const K_HEIGHT_VBIASED: i32 = 12;
const K_HEIGHT_BIASED: i32 = 13;
const K_STATE_CONST: i32 = 14;
const K_STATE_WEIGHTED: i32 = 15;
const K_STATE_RANDOMIZED: i32 = 16;
const K_STATE_RULE_BASED: i32 = 17;
const K_RULE_TAG: i32 = 18;
const K_RULE_BLOCK: i32 = 19;
const K_RULE_HEIGHT: i32 = 20;
const K_RULE_ALL: i32 = 21;
const K_RULE_ANY: i32 = 22;
const K_RULE_NOT: i32 = 23;
const K_PRED_TRUE: i32 = 24;
const K_PRED_FALSE: i32 = 25;
const K_PRED_BLOCKS: i32 = 26;
const K_PRED_TAG: i32 = 27;
const K_PRED_FLUIDS: i32 = 28;
const K_PRED_SOLID: i32 = 29;
const K_PRED_STURDY: i32 = 30;
const K_PRED_INSIDE_BOUNDS: i32 = 31;
const K_PRED_REPLACEABLE: i32 = 32;
const K_PRED_WOULD_SURVIVE: i32 = 33;
const K_PRED_UNOBSTRUCTED: i32 = 34;
const K_PRED_BIOMES: i32 = 35;
const K_PRED_ALL: i32 = 36;
const K_PRED_ANY: i32 = 37;
const K_PRED_NOT: i32 = 38;
const K_MOD_COUNT: i32 = 39;
const K_MOD_RARITY: i32 = 40;
const K_MOD_IN_SQUARE: i32 = 41;
const K_MOD_HEIGHT_RANGE: i32 = 42;
const K_MOD_HEIGHTMAP: i32 = 43;
const K_MOD_BLOCK_PRED: i32 = 44;
const K_MOD_SURF_REL: i32 = 45;
const K_MOD_OFFSET: i32 = 46;
const K_MOD_ENV_SCAN: i32 = 47;
const K_MOD_SURF_WATER: i32 = 48;
const K_MOD_COUNT_LAYER: i32 = 49;
const K_MOD_NOISE_THRESH: i32 = 50;
const K_MOD_NOISE_COUNT: i32 = 51;
const K_MOD_FIXED: i32 = 52;
const K_MOD_BIOME: i32 = 53;
const K_F_ORE: i32 = 54;
const K_F_DISK: i32 = 55;
const K_F_SIMPLE: i32 = 56;
const K_F_COLUMN: i32 = 57;
const K_F_MULTIFACE: i32 = 58;
const K_F_VINES: i32 = 59;
const K_F_VEGPATCH: i32 = 60;
const K_F_SPRING: i32 = 61;
const K_F_MAGMA: i32 = 62;
const K_F_SEL_RANDOM: i32 = 63;
const K_F_SEL_WEIGHTED: i32 = 64;
const K_F_SEL_SIMPLE: i32 = 65;
const K_F_SEL_BOOL: i32 = 66;
const K_F_SEQUENCE: i32 = 67;

// ---------------------------------------------------------------------------
// int / height providers
// ---------------------------------------------------------------------------
unsafe fn eval_int(node: i32, rng: &mut FRng) -> i32 {
    match node_kind(node) {
        K_INT_CONST => nf(node, 1),
        K_INT_UNIFORM => {
            let min = nf(node, 1);
            let max = nf(node, 2);
            min + rng.next_int_bound(max - min + 1)
        }
        K_INT_BIASED => {
            let min = nf(node, 1);
            let max = nf(node, 2);
            let inner = nf(node, 3);
            if max - min - inner + 1 <= 0 {
                return min;
            }
            let limit = rng.next_int_bound(max - min - inner + 1);
            rng.next_int_bound(limit + inner) + min
        }
        K_INT_VBIASED => {
            let min = nf(node, 1);
            let max = nf(node, 2);
            let inner = nf(node, 3);
            if max - min - inner + 1 <= 0 {
                return min;
            }
            let upper = min + rng.next_int_bound(max - (min + inner) + 1);
            let biased = min + rng.next_int_bound(upper - min);
            min + rng.next_int_bound(biased - min + inner)
        }
        K_INT_TRAPEZOID => {
            let min = nf(node, 1);
            let max = nf(node, 2);
            let plateau = nf(node, 3);
            if plateau == 0 && max == -min {
                return rng.next_int_bound(max + 1) - rng.next_int_bound(max + 1);
            }
            let range = max - min;
            if plateau == range {
                return min + rng.next_int_bound(range + 1);
            }
            let plateau_start = (range - plateau) / 2;
            let plateau_end = range - plateau_start;
            min + rng.next_int_bound(plateau_end + 1) + rng.next_int_bound(plateau_start + 1)
        }
        K_INT_CLAMPED => {
            let v = eval_int(nf(node, 1), rng);
            let lo = nf(node, 2);
            let hi = nf(node, 3);
            if v < lo { lo } else if v > hi { hi } else { v }
        }
        K_INT_WEIGHTED => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut total = 0;
            let mut i = 0;
            while i < n {
                total += int_at(off, i * 2);
                i += 1;
            }
            let mut pick = rng.next_int_bound(total);
            let mut i = 0;
            while i < n {
                pick -= int_at(off, i * 2);
                if pick < 0 {
                    return eval_int(int_at(off, i * 2 + 1), rng);
                }
                i += 1;
            }
            0
        }
        _ => 0,
    }
}

unsafe fn resolve_anchor(kind: i32, value: i32) -> i32 {
    match kind {
        0 => value,
        1 => W_MIN_Y + value,
        2 => W_MIN_Y + W_HEIGHT - 1 - value,
        3 => W_SEA + value,
        _ => value,
    }
}

unsafe fn eval_height(node: i32, rng: &mut FRng) -> i32 {
    let min = resolve_anchor(nf(node, 1), nf(node, 2));
    let max = resolve_anchor(nf(node, 3), nf(node, 4));
    if min > max {
        return min;
    }
    let rbi = |rng: &mut FRng, a: i32, b: i32| a + rng.next_int_bound(b - a + 1);
    match node_kind(node) {
        K_HEIGHT_CONST => min,
        K_HEIGHT_UNIFORM => rbi(rng, min, max),
        K_HEIGHT_TRAPEZOID => {
            let range = max - min;
            let plateau = nf(node, 5);
            if plateau >= range {
                return rbi(rng, min, max);
            }
            let plateau_start = (range - plateau) / 2;
            let plateau_end = range - plateau_start;
            min + rbi(rng, 0, plateau_end) + rbi(rng, 0, plateau_start)
        }
        K_HEIGHT_VBIASED => {
            let inner = nf(node, 5);
            if max - min - inner + 1 <= 0 {
                return min;
            }
            let upper = min + inner + rng.next_int_bound(max - (min + inner) + 1);
            let biased = min + rng.next_int_bound(upper - min);
            min + rng.next_int_bound(biased - min + inner)
        }
        K_HEIGHT_BIASED => {
            let inner = nf(node, 5);
            if max - min - inner + 1 <= 0 {
                return min;
            }
            let limit = rng.next_int_bound(max - min - inner + 1);
            rng.next_int_bound(limit + inner) + min
        }
        _ => min,
    }
}

// ---------------------------------------------------------------------------
// state providers, rule tests, block predicates
// ---------------------------------------------------------------------------
unsafe fn eval_state_provider(node: i32, rng: &mut FRng, x: i32, y: i32, z: i32) -> i32 {
    match node_kind(node) {
        K_STATE_CONST => nf(node, 1),
        K_STATE_WEIGHTED => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut total = 0;
            let mut i = 0;
            while i < n {
                total += int_at(off, i * 2);
                i += 1;
            }
            let mut roll = rng.next_int_bound(total);
            let mut i = 0;
            while i < n {
                roll -= int_at(off, i * 2);
                if roll < 0 {
                    return eval_state_provider(int_at(off, i * 2 + 1), rng, x, y, z);
                }
                i += 1;
            }
            -1
        }
        K_STATE_RANDOMIZED => {
            let base = eval_state_provider(nf(node, 1), rng, x, y, z);
            if base < 0 {
                return -1;
            }
            let v = eval_int(nf(node, 2), rng);
            let prop_name = nf(node, 3);
            with_int_property(base, prop_name, v)
        }
        K_STATE_RULE_BASED => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                let pred = int_at(off, i * 2);
                if test_block_predicate(pred, x, y, z) {
                    let s = eval_state_provider(int_at(off, i * 2 + 1), rng, x, y, z);
                    if s >= 0 {
                        return s;
                    }
                }
                i += 1;
            }
            let fb = nf(node, 3);
            if fb >= 0 && node_kind(fb) != 0 {
                eval_state_provider(fb, rng, x, y, z)
            } else {
                -1
            }
        }
        _ => -1,
    }
}

/// withProperty263(state, prop, number): value is String(number).
unsafe fn with_int_property(state: i32, prop_name: i32, value: i32) -> i32 {
    let bid = state_block(state);
    let np = block_field(bid, 4);
    let poff = block_field(bid, 5) as usize;
    let mut i = 0i32;
    while i < np {
        let pi = poff + i as usize;
        if prop_field(pi, 0) == prop_name {
            let ptype = prop_field(pi, 1);
            if ptype == 0 {
                // bool property: JS compares String(number) against "true"
                return state;
            }
            let numv = prop_field(pi, 2);
            let voff = prop_field(pi, 3) as usize;
            let mut p = 0;
            while p < numv {
                let vs = ld_u32(T_PROP_VALUES + (voff + p as usize) * 4) as i32;
                if int_str_eq(vs, value) {
                    let mut stride = 1i32;
                    let mut j = i + 1;
                    while j < np {
                        stride *= prop_field(poff + j as usize, 2);
                        j += 1;
                    }
                    let min = block_field(bid, 1);
                    let index = state - min;
                    let old_pos = (index / stride) % numv;
                    return state - old_pos * stride + p * stride;
                }
                p += 1;
            }
            return state;
        }
        i += 1;
    }
    state
}

unsafe fn int_str_eq(str_idx: i32, v: i32) -> bool {
    let b = str_bytes(str_idx);
    let mut buf = [0u8; 12];
    let neg = v < 0;
    let mut u = if neg { -(v as i64) } else { v as i64 };
    let mut n = 0usize;
    if u == 0 {
        buf[0] = b'0';
        n = 1;
    } else {
        let mut tmp = [0u8; 12];
        while u > 0 {
            tmp[n] = b'0' + (u % 10) as u8;
            u /= 10;
            n += 1;
        }
        let mut i = 0;
        if neg {
            buf[0] = b'-';
            i = 1;
        }
        let mut j = n;
        while j > 0 {
            j -= 1;
            buf[i] = tmp[j];
            i += 1;
        }
        n = i;
    }
    b == &buf[..n]
}

unsafe fn test_rule(node: i32, state: i32, x: i32, y: i32, z: i32) -> bool {
    match node_kind(node) {
        K_RULE_TAG => state_tag(state, nf(node, 1)),
        K_RULE_BLOCK => state_name(state) == nf(node, 1),
        K_RULE_HEIGHT => y >= nf(node, 1) && y <= nf(node, 2),
        K_RULE_ALL => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                if !test_rule(int_at(off, i), state, x, y, z) {
                    return false;
                }
                i += 1;
            }
            true
        }
        K_RULE_ANY => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                if test_rule(int_at(off, i), state, x, y, z) {
                    return true;
                }
                i += 1;
            }
            false
        }
        K_RULE_NOT => !test_rule(nf(node, 1), state, x, y, z),
        _ => false,
    }
}

unsafe fn name_in_list(state: i32, off: i32, count: i32) -> bool {
    let name = state_name(state);
    let mut i = 0;
    while i < count {
        let kind = int_at(off, i * 2);
        let idx = int_at(off, i * 2 + 1);
        if kind == 0 {
            if name_eq(name, idx) {
                return true;
            }
        } else if state_tag(state, idx) {
            return true;
        }
        i += 1;
    }
    false
}

unsafe fn test_block_predicate(node: i32, x: i32, y: i32, z: i32) -> bool {
    if node < 0 {
        return true;
    }
    // BlockPredicate.offset: the predicate reads the world at pos + offset.
    // The combinator children (all_of/any_of/not) are tested with the
    // un-offset position and apply their own offset, as in Java.
    let ox = x + nf(node, 9);
    let oy = y + nf(node, 10);
    let oz = z + nf(node, 11);
    match node_kind(node) {
        K_PRED_TRUE => true,
        K_PRED_FALSE => false,
        K_PRED_BLOCKS => name_in_list(state_at(ox, oy, oz), nf(node, 1), nf(node, 2)),
        K_PRED_TAG => state_tag(state_at(ox, oy, oz), nf(node, 1)),
        K_PRED_FLUIDS => {
            let f = fluid_of(state_at(ox, oy, oz));
            if f == 0 {
                return false;
            }
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                let idx = int_at(off, i * 2 + 1);
                if f == 1 && str_is(idx, "water") {
                    return true;
                }
                if f == 2 && str_is(idx, "lava") {
                    return true;
                }
                i += 1;
            }
            false
        }
        K_PRED_SOLID => is_solid(state_at(ox, oy, oz)),
        K_PRED_STURDY => is_solid(state_at(ox, oy, oz)),
        K_PRED_INSIDE_BOUNDS => {
            oy >= W_MIN_Y && oy < W_MIN_Y + W_HEIGHT && in_world(ox, oz)
        }
        K_PRED_REPLACEABLE => !is_solid(state_at(ox, oy, oz)),
        K_PRED_WOULD_SURVIVE => can_survive(nf(node, 1), ox, oy, oz),
        K_PRED_UNOBSTRUCTED => true,
        K_PRED_BIOMES => {
            let biome = biome_id_at_fuzzed(ox, oy, oz);
            let bname = biome_name_of(biome);
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                if bname >= 0 && name_eq(bname, int_at(off, i)) {
                    return true;
                }
                i += 1;
            }
            false
        }
        K_PRED_ALL => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                if !test_block_predicate(int_at(off, i), x, y, z) {
                    return false;
                }
                i += 1;
            }
            true
        }
        K_PRED_ANY => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                if test_block_predicate(int_at(off, i), x, y, z) {
                    return true;
                }
                i += 1;
            }
            false
        }
        K_PRED_NOT => !test_block_predicate(nf(node, 1), x, y, z),
        _ => true,
    }
}

// biome name string index per biome id: the table stores biome rows, not names.
// The bridge uploads a name-index array at setup (biomeNamePtr).
static mut T_BIOME_NAME: usize = 0;
unsafe fn biome_name_of(biome: i32) -> i32 {
    if biome < 0 || T_BIOME_NAME == 0 {
        return -1;
    }
    ld_i32(T_BIOME_NAME + (biome as usize) * 4)
}

// ---- canSurvive ------------------------------------------------------------
unsafe fn can_survive(state: i32, x: i32, y: i32, z: i32) -> bool {
    let bid = state_block(state);
    let name = block_name(bid);
    let below = state_at(x, y - 1, z);
    let fluid = fluid_of(state_at(x, y, z));
    if name == NM_SEAGRASS || name == NM_TALL_SEAGRASS {
        return fluid == 1 && is_solid(below);
    }
    if name == NM_MOSS_CARPET || name == NM_PALE_MOSS_CARPET {
        return is_solid(below);
    }
    if name == NM_SMALL_DRIPLEAF {
        return state_tag(below, TAG_SUPPORTS_SMALL_DRIPLEAF) && fluid == 1;
    }
    if is_vegetation_block(name) {
        return state_tag(below, TAG_SUPPORTS_VEG);
    }
    if name_ends_with(name, "_sapling") {
        return state_tag(below, TAG_SUPPORTS_VEG);
    }
    if name == NM_MANGROVE_PROPAGULE {
        return state_tag(below, TAG_SUPPORTS_MANGROVE);
    }
    if name == NM_SUGAR_CANE {
        if !state_tag(below, TAG_DIRT) && !state_tag(below, TAG_SAND) {
            return false;
        }
        let wy = y - 1;
        let dirs: [(i32, i32); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];
        let mut i = 0;
        while i < 4 {
            let nx = x + dirs[i].0;
            let nz = z + dirs[i].1;
            if fluid_of(state_at(nx, wy, nz)) == 1 {
                return true;
            }
            if state_name(state_at(nx, wy, nz)) == NM_FROSTED_ICE {
                return true;
            }
            i += 1;
        }
        return false;
    }
    true
}

unsafe fn is_vegetation_block(name: i32) -> bool {
    name == NM_SHORT_GRASS || name == NM_TALL_GRASS || name == NM_FERN || name == NM_LARGE_FERN
        || name == NM_AZALEA || name == NM_FLOWERING_AZALEA || name == NM_BUSH
        || name == NM_FIREFLY_BUSH || name == NM_DANDELION || name == NM_POPPY
        || name == NM_BLUE_ORCHID || name == NM_ALLIUM || name == NM_AZURE_BLUET
        || name == NM_RED_TULIP || name == NM_ORANGE_TULIP || name == NM_WHITE_TULIP
        || name == NM_PINK_TULIP || name == NM_OXEYE_DAISY || name == NM_CORNFLOWER
        || name == NM_LILY || name == NM_WITHER_ROSE || name == NM_TORCHFLOWER
        || name == NM_OPEN_EYEBLOSSOM || name == NM_CLOSED_EYEBLOSSOM
        || name == NM_BROWN_MUSHROOM || name == NM_RED_MUSHROOM
}

// ---------------------------------------------------------------------------
// placement modifiers
// ---------------------------------------------------------------------------
#[derive(Clone, Copy)]
struct Pos {
    x: i32,
    y: i32,
    z: i32,
}

// Output buffer for one modifier call.
static mut OUT: [Pos; 1024] = [Pos { x: 0, y: 0, z: 0 }; 1024];
static mut OUT_N: usize = 0;

#[inline(always)]
unsafe fn out_push(x: i32, y: i32, z: i32) {
    if OUT_N < 1024 {
        OUT[OUT_N] = Pos { x, y, z };
        OUT_N += 1;
    }
}

unsafe fn find_on_ground_y(x: i32, y_start: i32, z: i32, layer: i32) -> i32 {
    let empty = |s: i32| is_air(s) || fluid_of(s) != 0;
    let mut current_layer = 0;
    let mut current = state_at(x, y_start, z);
    let mut y = y_start;
    while y >= W_MIN_Y + 1 {
        let below = state_at(x, y - 1, z);
        let below_name = state_name(below);
        if !empty(below) && empty(current) && below_name != crate::features::bedrock_name() {
            if current_layer == layer {
                return y;
            }
            current_layer += 1;
        }
        current = below;
        y -= 1;
    }
    i32::MIN
}

unsafe fn modify_once(node: i32, pos: &Pos) {
    OUT_N = 0;
    match node_kind(node) {
        K_MOD_COUNT => {
            let n = eval_int(nf(node, 1), &mut RNG);
            let mut i = 0;
            while i < n {
                out_push(pos.x, pos.y, pos.z);
                i += 1;
            }
        }
        K_MOD_RARITY => {
            let roll = RNG.next_float();
            let chance = dbl(nf(node, 1)) as f32 as f64;
            if roll < 1.0 / chance {
                out_push(pos.x, pos.y, pos.z);
            }
        }
        K_MOD_IN_SQUARE => {
            let ox = RNG.next_int_bound(16);
            let oz = RNG.next_int_bound(16);
            out_push(pos.x + ox, pos.y, pos.z + oz);
        }
        K_MOD_HEIGHT_RANGE => {
            let y = eval_height(nf(node, 1), &mut RNG);
            out_push(pos.x, y, pos.z);
        }
        K_MOD_HEIGHTMAP => {
            let h = height_at(pos.x, pos.z, nf(node, 1));
            if h > W_MIN_Y {
                out_push(pos.x, h, pos.z);
            }
        }
        K_MOD_BLOCK_PRED => {
            if test_block_predicate(nf(node, 1), pos.x, pos.y, pos.z) {
                out_push(pos.x, pos.y, pos.z);
            }
        }
        K_MOD_SURF_REL => {
            let surface = height_at(pos.x, pos.z, nf(node, 1));
            let min_y = surface.saturating_add(nf(node, 2));
            let max_y = surface.saturating_add(nf(node, 3));
            if min_y <= pos.y && pos.y <= max_y {
                out_push(pos.x, pos.y, pos.z);
            }
        }
        K_MOD_OFFSET => {
            let ox = eval_int(nf(node, 1), &mut RNG);
            let oy = eval_int(nf(node, 2), &mut RNG);
            let oz = eval_int(nf(node, 3), &mut RNG);
            out_push(pos.x + ox, pos.y + oy, pos.z + oz);
        }
        K_MOD_ENV_SCAN => {
            let dir = nf(node, 1);
            let max_steps = nf(node, 2) as u32;
            let allowed = nf(node, 3);
            let target = nf(node, 4);
            let mut x = pos.x;
            let mut y = pos.y;
            let z = pos.z;
            if !test_block_predicate(allowed, x, y, z) {
                return;
            }
            let mut i = 0u32;
            while i < max_steps {
                if test_block_predicate(target, x, y, z) {
                    out_push(x, y, z);
                    return;
                }
                y += dir;
                if y < W_MIN_Y || y >= W_MIN_Y + W_HEIGHT {
                    return;
                }
                if !test_block_predicate(allowed, x, y, z) {
                    break;
                }
                i += 1;
            }
            if test_block_predicate(target, x, y, z) {
                out_push(x, y, z);
            }
        }
        K_MOD_SURF_WATER => {
            let floor = height_at(pos.x, pos.z, 2);
            let surface = height_at(pos.x, pos.z, 3);
            if surface - floor <= nf(node, 1) {
                out_push(pos.x, pos.y, pos.z);
            }
        }
        K_MOD_COUNT_LAYER => {
            let mut layer = 0;
            loop {
                let mut found_any = false;
                let n = eval_int(nf(node, 1), &mut RNG);
                let mut i = 0;
                while i < n {
                    let x = pos.x + RNG.next_int_bound(16);
                    let z = pos.z + RNG.next_int_bound(16);
                    let y_start = height_at(x, z, 4);
                    let y = find_on_ground_y(x, y_start, z, layer);
                    if y == i32::MIN {
                        i += 1;
                        continue;
                    }
                    out_push(x, y, z);
                    found_any = true;
                    i += 1;
                }
                layer += 1;
                if !found_any {
                    break;
                }
            }
        }
        K_MOD_NOISE_THRESH => {
            let nz = simplex_get(pos.x as f64 / 200.0, pos.z as f64 / 200.0);
            let n = if (nz as f64) < dbl(nf(node, 1)) { nf(node, 2) } else { nf(node, 3) };
            let mut i = 0;
            while i < n {
                out_push(pos.x, pos.y, pos.z);
                i += 1;
            }
        }
        K_MOD_NOISE_COUNT => {
            let factor = dbl(nf(node, 1));
            let offset = dbl(nf(node, 2));
            let ratio = dbl(nf(node, 3));
            let nz = simplex_get(pos.x as f64 / factor, pos.z as f64 / factor) as f64;
            let n = ((nz + offset) * ratio).ceil() as i32;
            let mut i = 0;
            while i < n {
                out_push(pos.x, pos.y, pos.z);
                i += 1;
            }
        }
        K_MOD_FIXED => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                let bx = int_at(off, i * 3);
                let by = int_at(off, i * 3 + 1);
                let bz = int_at(off, i * 3 + 2);
                if fldiv(bx, 16) == fldiv(pos.x, 16) && fldiv(bz, 16) == fldiv(pos.z, 16) {
                    out_push(bx, by, bz);
                }
                i += 1;
            }
        }
        K_MOD_BIOME => {
            let biome = biome_id_at_fuzzed(pos.x, pos.y, pos.z);
            if biome_has_feature(biome, CUR_PLACED) {
                out_push(pos.x, pos.y, pos.z);
            }
        }
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// features
// ---------------------------------------------------------------------------
unsafe fn place_with_feature(placed_idx: i32, origin: Pos) -> bool {
    let mut entry = T_PLACED_ARR[placed_idx as usize];
    if entry.mod_count == 0 {
        return eval_feature(entry.feature, &origin);
    }
    let mut stack: [Pos; 2048] = [Pos { x: 0, y: 0, z: 0 }; 2048];
    let mut stack_idx: [i32; 2048] = [0; 2048];
    let mut sp: usize = 0;
    stack[0] = Pos { x: origin.x, y: origin.y, z: origin.z };
    stack_idx[0] = 0;
    sp = 1;
    let mut placed_any = false;
    while sp > 0 {
        sp -= 1;
        let pos = Pos { x: stack[sp].x, y: stack[sp].y, z: stack[sp].z };
        let index = stack_idx[sp];
        if index >= entry.mod_count {
            continue;
        }
        let mod_node = int_at(entry.mod_off, index);
        modify_once(mod_node, &pos);
        let next = index + 1;
        if next < entry.mod_count {
            let mut i = OUT_N;
            while i > 0 {
                i -= 1;
                if sp < 2048 {
                    stack[sp] = Pos { x: OUT[i].x, y: OUT[i].y, z: OUT[i].z };
                    stack_idx[sp] = next;
                    sp += 1;
                }
            }
        } else {
            let mut i = 0;
            while i < OUT_N {
                let p = Pos { x: OUT[i].x, y: OUT[i].y, z: OUT[i].z };
                let ok = with_feature_id(entry.feature, &p, placed_idx);
                placed_any = ok || placed_any;
                i += 1;
            }
        }
    }
    placed_any
}

// Feature evaluation needs the current placed index for nested biome filters
// (ctx.featureId is the top-level placed feature).

unsafe fn with_feature_id(fnode: i32, p: &Pos, _placed_idx: i32) -> bool {
    // ctx.featureId stays the top-level placed feature for nested features.
    eval_feature(fnode, p)
}

unsafe fn place_nested(placed_idx: i32, origin: Pos) -> bool {
    if placed_idx < 0 || placed_idx >= (T_PLACED_ARR.len() as i32) {
        return false;
    }
    place_with_feature(placed_idx, origin)
}

unsafe fn eval_feature(node: i32, origin: &Pos) -> bool {
    match node_kind(node) {
        K_F_ORE => eval_ore(node, origin),
        K_F_DISK => eval_disk(node, origin),
        K_F_SIMPLE => eval_simple(node, origin),
        K_F_COLUMN => eval_column(node, origin),
        K_F_MULTIFACE => eval_multiface(node, origin),
        K_F_VINES => eval_vines(origin),
        K_F_VEGPATCH => eval_vegpatch(node, origin),
        K_F_SPRING => eval_spring(node, origin),
        K_F_MAGMA => eval_magma(node, origin),
        K_F_SEL_RANDOM => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                let f = RNG.next_float();
                if f < dbl(int_at(off, i * 2)) {
                    return place_nested(int_at(off, i * 2 + 1), Pos { x: origin.x, y: origin.y, z: origin.z });
                }
                i += 1;
            }
            place_nested(nf(node, 3), Pos { x: origin.x, y: origin.y, z: origin.z })
        }
        K_F_SEL_WEIGHTED => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            if n == 0 {
                return false;
            }
            let mut total = 0;
            let mut i = 0;
            while i < n {
                total += int_at(off, i * 2);
                i += 1;
            }
            let mut roll = RNG.next_int_bound(total);
            let mut i = 0;
            while i < n {
                roll -= int_at(off, i * 2);
                if roll < 0 {
                    return place_nested(int_at(off, i * 2 + 1), Pos { x: origin.x, y: origin.y, z: origin.z });
                }
                i += 1;
            }
            false
        }
        K_F_SEL_SIMPLE => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            if n == 0 {
                return false;
            }
            let idx = RNG.next_int_bound(n);
            place_nested(int_at(off, idx), Pos { x: origin.x, y: origin.y, z: origin.z })
        }
        K_F_SEL_BOOL => {
            let pick = if RNG.next_bool() { nf(node, 1) } else { nf(node, 2) };
            place_nested(pick, Pos { x: origin.x, y: origin.y, z: origin.z })
        }
        K_F_SEQUENCE => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                if !place_nested(int_at(off, i), Pos { x: origin.x, y: origin.y, z: origin.z }) {
                    return false;
                }
                i += 1;
            }
            true
        }
        _ => false,
    }
}

// ---- ore ------------------------------------------------------------------
static mut ORE_DATA: [f64; 4 * 256] = [0.0; 4 * 256];
static mut ORE_TESTED: [u8; 1 << 15] = [0; 1 << 15];

// Compiled rule test cache: rule node -> tag/block check. We evaluate the node
// directly (it is a small tree), the same answers as the JS lookup table.
unsafe fn can_place_ore(rule: i32, state: i32, x: i32, y: i32, z: i32, discard: f64) -> bool {
    if !test_rule(rule, state, x, y, z) {
        return false;
    }
    if discard <= 0.0 {
        return true;
    }
    if discard < 1.0 && RNG.next_float() >= discard {
        return true;
    }
    // adjacency check: any of the six neighbours is state 0 (air)
    if state_at(x, y - 1, z) == 0 || state_at(x, y + 1, z) == 0 || state_at(x, y, z - 1) == 0
        || state_at(x, y, z + 1) == 0 || state_at(x - 1, y, z) == 0 || state_at(x + 1, y, z) == 0
    {
        return false;
    }
    true
}

unsafe fn eval_ore(node: i32, origin: &Pos) -> bool {
    let size = nf(node, 1) as usize;
    if size == 0 || size > 256 {
        return false;
    }
    let discard = dbl(nf(node, 2)) as f32 as f64;
    let targets_off = nf(node, 3);
    let targets_n = nf(node, 4);
    let pi_f = core::f64::consts::PI as f32 as f64; // f(Math.PI)
    let dir = (RNG.next_float() * pi_f) as f32;
    let spread_xy = ((size as f64) / 8.0) as f32;
    let t1 = ((size as f64) / 16.0) as f32;
    let t2 = ((t1 as f64) * 2.0) as f32;
    let t3 = ((t2 as f64) + 1.0) as f32;
    let max_radius = ((t3 as f64) / 2.0).ceil() as i32;
    let sin_dir = (dir as f64).sin() as f32;
    let cos_dir = (dir as f64).cos() as f32;
    let x0 = origin.x as f64 + (sin_dir as f64) * (spread_xy as f64);
    let x1 = origin.x as f64 - (sin_dir as f64) * (spread_xy as f64);
    let z0 = origin.z as f64 + (cos_dir as f64) * (spread_xy as f64);
    let z1 = origin.z as f64 - (cos_dir as f64) * (spread_xy as f64);
    let y0 = origin.y + RNG.next_int_bound(3) - 2;
    let y1 = origin.y + RNG.next_int_bound(3) - 2;
    let ceil_spread = (spread_xy as f64).ceil() as i32;
    let x_start = origin.x - ceil_spread - max_radius;
    let y_start = origin.y - 2 - max_radius;
    let z_start = origin.z - ceil_spread - max_radius;
    let size_xz = 2 * (ceil_spread + max_radius);
    let size_y = 2 * (2 + max_radius);

    let mut skip = true;
    let mut x = x_start;
    while x <= x_start + size_xz && skip {
        let mut z = z_start;
        while z <= z_start + size_xz {
            if y_start <= height_at(x, z, 0) {
                skip = false;
                break;
            }
            z += 1;
        }
        x += 1;
    }
    if skip {
        return false;
    }

    let tested_n = (size_xz as usize + 1) * (size_y as usize) * (size_xz as usize + 1);
    if tested_n > ORE_TESTED.len() {
        return false;
    }
    let mut i = 0;
    while i < tested_n {
        ORE_TESTED[i] = 0;
        i += 1;
    }

    let mut i = 0usize;
    while i < size {
        let step = ((i as f32) / (size as f32)) as f32;
        let xx = x0 + (step as f64) * (x1 - x0);
        let yy = y0 as f64 + (step as f64) * ((y1 - y0) as f64);
        let zz = z0 + (step as f64) * (z1 - z0);
        let ss = RNG.next_double() * (size as f64) / 16.0;
        let arg = ((pi_f * (step as f64)) as f32) as f32;
        let ms = terrain::sin_tbl(arg) as f64;
        let r = ((((ms + 1.0) as f32) as f64) * ss + 1.0) / 2.0;
        ORE_DATA[i * 4] = xx;
        ORE_DATA[i * 4 + 1] = yy;
        ORE_DATA[i * 4 + 2] = zz;
        ORE_DATA[i * 4 + 3] = r;
        i += 1;
    }
    let mut i = 0usize;
    while i < size - 1 {
        if ORE_DATA[i * 4 + 3] <= 0.0 {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        while j < size {
            if ORE_DATA[j * 4 + 3] <= 0.0 {
                j += 1;
                continue;
            }
            let dr = ORE_DATA[i * 4 + 3] - ORE_DATA[j * 4 + 3];
            let dx = ORE_DATA[i * 4] - ORE_DATA[j * 4];
            let dy = ORE_DATA[i * 4 + 1] - ORE_DATA[j * 4 + 1];
            let dz = ORE_DATA[i * 4 + 2] - ORE_DATA[j * 4 + 2];
            if !(dr * dr > dx * dx + dy * dy + dz * dz) {
                j += 1;
                continue;
            }
            if dr > 0.0 {
                ORE_DATA[j * 4 + 3] = -1.0;
            } else {
                ORE_DATA[i * 4 + 3] = -1.0;
            }
            j += 1;
        }
        i += 1;
    }
    let mut placed = 0;
    let mut i = 0usize;
    while i < size {
        let r = ORE_DATA[i * 4 + 3];
        if r < 0.0 {
            i += 1;
            continue;
        }
        let xx = ORE_DATA[i * 4];
        let yy = ORE_DATA[i * 4 + 1];
        let zz = ORE_DATA[i * 4 + 2];
        let x_min = ((xx - r).floor() as i32).max(x_start);
        let y_min = ((yy - r).floor() as i32).max(y_start);
        let z_min = ((zz - r).floor() as i32).max(z_start);
        let x_max = ((xx + r).floor() as i32).max(x_min);
        let y_max = ((yy + r).floor() as i32).max(y_min);
        let z_max = ((zz + r).floor() as i32).max(z_min);
        let mut x = x_min;
        while x <= x_max {
            let xd = ((x as f64 + 0.5) - xx) / r;
            if !(xd * xd < 1.0) {
                x += 1;
                continue;
            }
            let mut y = y_min;
            while y <= y_max {
                let yd = ((y as f64 + 0.5) - yy) / r;
                if !(xd * xd + yd * yd < 1.0) {
                    y += 1;
                    continue;
                }
                let mut z = z_min;
                while z <= z_max {
                    let zd = ((z as f64 + 0.5) - zz) / r;
                    if !(xd * xd + yd * yd + zd * zd < 1.0) {
                        z += 1;
                        continue;
                    }
                    if y < W_MIN_Y || y >= W_MIN_Y + W_HEIGHT {
                        z += 1;
                        continue;
                    }
                    let bi = (x - x_start) + (y - y_start) * size_xz + (z - z_start) * size_xz * size_y;
                    if bi < 0 || bi as usize >= tested_n {
                        z += 1;
                        continue;
                    }
                    if ORE_TESTED[bi as usize] != 0 {
                        z += 1;
                        continue;
                    }
                    ORE_TESTED[bi as usize] = 1;
                    if !ensure_can_write(x, y, z) {
                        z += 1;
                        continue;
                    }
                    let state = state_at(x, y, z);
                    let mut t = 0;
                    while t < targets_n {
                        let rule = int_at(targets_off, t * 2);
                        let st = int_at(targets_off, t * 2 + 1);
                        if can_place_ore(rule, state, x, y, z, discard) {
                            set_state(x, y, z, st);
                            placed += 1;
                            break;
                        }
                        t += 1;
                    }
                    z += 1;
                }
                y += 1;
            }
            x += 1;
        }
        i += 1;
    }
    placed > 0
}

// ---- disk ------------------------------------------------------------------
unsafe fn eval_disk(node: i32, origin: &Pos) -> bool {
    let half = nf(node, 1);
    let radius = eval_int(nf(node, 2), &mut RNG);
    let target = nf(node, 3);
    let provider = nf(node, 4);
    let top = origin.y + half;
    let bottom = origin.y - half - 1;
    let mut placed_any = false;
    let mut z = origin.z - radius;
    while z <= origin.z + radius {
        let mut x = origin.x - radius;
        while x <= origin.x + radius {
            let dx = x - origin.x;
            let dz = z - origin.z;
            if dx * dx + dz * dz > radius * radius {
                x += 1;
                continue;
            }
            let mut y = top;
            while y > bottom {
                if !test_block_predicate(target, x, y, z) {
                    y -= 1;
                    continue;
                }
                let state = eval_state_provider(provider, &mut RNG, x, y, z);
                if state < 0 {
                    y -= 1;
                    continue;
                }
                set_state(x, y, z, state);
                placed_any = true;
                y -= 1;
            }
            x += 1;
        }
        z += 1;
    }
    placed_any
}

// ---- simple block ----------------------------------------------------------
unsafe fn is_double_plant(name: i32) -> bool {
    let mut i = 0;
    while i < DOUBLE_PLANTS.len() {
        if DOUBLE_PLANTS[i] >= 0 && DOUBLE_PLANTS[i] == name {
            return true;
        }
        i += 1;
    }
    false
}

unsafe fn eval_simple(node: i32, origin: &Pos) -> bool {
    let state = eval_state_provider(nf(node, 1), &mut RNG, origin.x, origin.y, origin.z);
    if state < 0 {
        return false;
    }
    if !can_survive(state, origin.x, origin.y, origin.z) {
        return false;
    }
    let name = state_name(state);
    if is_double_plant(name) {
        let upper = state_with_prop(state, NM_HALF, NM_UPPER);
        let ax = origin.x;
        let ay = origin.y + 1;
        let az = origin.z;
        let above = state_at(ax, ay, az);
        if !is_air(above) {
            let above_fluid = fluid_of(above);
            let own_fluid = fluid_of(state);
            if !(above_fluid == own_fluid && above_fluid != 0) {
                return false;
            }
        }
        set_state(origin.x, origin.y, origin.z, state);
        set_state(ax, ay, az, upper);
        return true;
    }
    set_state(origin.x, origin.y, origin.z, state);
    true
}

// ---- block column ----------------------------------------------------------
const DIR_VEC: [[i32; 3]; 6] = [
    [0, 1, 0], [0, -1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0],
];

#[inline(always)]
fn move_pos(p: &Pos, dir: i32, n: i32) -> Pos {
    let v = DIR_VEC[dir as usize];
    Pos { x: p.x + v[0] * n, y: p.y + v[1] * n, z: p.z + v[2] * n }
}

unsafe fn eval_column(node: i32, origin: &Pos) -> bool {
    let off = nf(node, 1);
    let n_layers = nf(node, 2);
    let dir = nf(node, 3);
    let prioritize_tip = nf(node, 4) != 0;
    let allowed = nf(node, 5);
    let mut heights: [i32; 32] = [0; 32];
    if n_layers > 32 {
        return false;
    }
    let mut total = 0;
    let mut i = 0;
    while i < n_layers {
        let h = eval_int(int_at(off, i * 2), &mut RNG);
        heights[i as usize] = h;
        total += h;
        i += 1;
    }
    if total == 0 {
        return false;
    }
    let mut next = move_pos(origin, dir, 1);
    let mut y = 0;
    while y < total {
        if !test_block_predicate(allowed, next.x, next.y, next.z) {
            // truncateColumn
            let mut amount = total - y;
            let step: i32 = if prioritize_tip { 1 } else { -1 };
            let mut idx: i32 = if prioritize_tip { 0 } else { n_layers - 1 };
            while amount > 0 && idx >= 0 && idx < n_layers {
                let remove = heights[idx as usize].min(amount);
                heights[idx as usize] -= remove;
                amount -= remove;
                idx += step;
            }
            break;
        }
        next = move_pos(&next, dir, 1);
        y += 1;
    }
    let mut place = Pos { x: origin.x, y: origin.y, z: origin.z };
    let mut i = 0;
    while i < n_layers {
        let count = heights[i as usize];
        let mut k = 0;
        while k < count {
            let state = eval_state_provider(int_at(off, i * 2 + 1), &mut RNG, place.x, place.y, place.z);
            if state < 0 {
                break;
            }
            set_state(place.x, place.y, place.z, state);
            place = move_pos(&place, dir, 1);
            k += 1;
        }
        i += 1;
    }
    true
}

// ---- multiface growth (glow lichen, sculk vein) ----------------------------
unsafe fn is_air_or_water(x: i32, y: i32, z: i32) -> bool {
    let s = state_at(x, y, z);
    is_air(s) || state_name(s) == NM_WATER
}

unsafe fn multiface_state(name_idx: i32, old_state: i32, dir: i32, waterlogged: bool) -> i32 {
    let bid = block_by_name(name_idx);
    if bid < 0 {
        return 0;
    }
    let min = block_field(bid, 1);
    let np = block_field(bid, 4);
    let poff = block_field(bid, 5) as usize;
    let old_name = state_name(old_state);
    let old_is_same = old_name == name_idx;
    let face_prop: i32 = match dir {
        0 => NM_UP,
        1 => NM_DOWN,
        2 => NM_NORTH,
        3 => NM_SOUTH,
        4 => NM_WEST,
        _ => NM_EAST,
    };
    let mut index = 0i32;
    let mut i = 0i32;
    while i < np {
        let pi = poff + i as usize;
        let pname = prop_field(pi, 0);
        let ptype = prop_field(pi, 1);
        let numv = prop_field(pi, 2);
        let mut stride = 1i32;
        let mut j = i + 1;
        while j < np {
            stride *= prop_field(poff + j as usize, 2);
            j += 1;
        }
        let pos = if pname == face_prop {
            0 // true
        } else if pname == NM_WATERLOGGED {
            if waterlogged { 0 } else { 1 }
        } else if old_is_same && ptype == 0 {
            // copy the old bool value
            let old_index = old_state - min;
            let old_pos = (old_index / stride) % numv;
            old_pos
        } else if ptype == 0 {
            1 // false
        } else {
            0
        };
        let _ = ptype;
        index += pos * stride;
        i += 1;
    }
    min + index
}

unsafe fn place_if_possible(
    name_idx: i32, pos: &Pos, old_state: i32, dirs: &[i32], can_off: i32, can_n: i32,
) -> bool {
    let mut k = 0;
    while k < dirs.len() {
        let d = dirs[k];
        let v = DIR_VEC[d as usize];
        let sx = pos.x + v[0];
        let sy = pos.y + v[1];
        let sz = pos.z + v[2];
        let support = state_at(sx, sy, sz);
        if !name_in_list(support, can_off, can_n) {
            k += 1;
            continue;
        }
        if !is_solid(support) {
            k += 1;
            continue;
        }
        let water = fluid_of(state_at(pos.x, pos.y, pos.z)) == 1;
        let state = multiface_state(name_idx, old_state, d, water);
        set_state(pos.x, pos.y, pos.z, state);
        return true;
    }
    false
}

unsafe fn valid_directions(flags: i32, exclude: i32, out: &mut [i32; 6]) -> usize {
    let can_floor = flags & 1 != 0;
    let can_ceiling = flags & 2 != 0;
    let can_wall = flags & 4 != 0;
    let mut n = 0;
    if can_ceiling && exclude != 0 {
        out[n] = 0;
        n += 1;
    }
    if can_floor && exclude != 1 {
        out[n] = 1;
        n += 1;
    }
    if can_wall {
        let d = [2, 3, 4, 5];
        let mut i = 0;
        while i < 4 {
            if d[i] != exclude {
                out[n] = d[i];
                n += 1;
            }
            i += 1;
        }
    }
    n
}

unsafe fn shuffle_dirs(rng: &mut FRng, arr: &mut [i32], n: usize) {
    let mut i = n;
    while i > 1 {
        let j = rng.next_int_bound(i as i32) as usize;
        let t = arr[i - 1];
        arr[i - 1] = arr[j];
        arr[j] = t;
        i -= 1;
    }
}

unsafe fn eval_multiface(node: i32, origin: &Pos) -> bool {
    let name_idx = nf(node, 1);
    let search_range = nf(node, 2);
    let flags = nf(node, 3);
    let can_off = nf(node, 5);
    let can_n = nf(node, 6);
    if !is_air_or_water(origin.x, origin.y, origin.z) {
        return false;
    }
    let mut dirs = [0i32; 6];
    let dn = valid_directions(flags, -1, &mut dirs);
    shuffle_dirs(&mut RNG, &mut dirs, dn);
    let old_state = state_at(origin.x, origin.y, origin.z);
    if place_if_possible(name_idx, origin, old_state, &dirs[..dn], can_off, can_n) {
        return true;
    }
    let mut si = 0;
    while si < dn {
        let search_dir = dirs[si];
        let excl: i32 = if search_dir == 0 {
            1
        } else if search_dir == 1 {
            0
        } else {
            search_dir
        };
        let mut pd = [0i32; 6];
        let pn = valid_directions(flags, excl, &mut pd);
        shuffle_dirs(&mut RNG, &mut pd, pn);
        let v = DIR_VEC[search_dir as usize];
        let mut i = 0;
        while i < search_range {
            let p = Pos {
                x: origin.x + v[0] * (i + 1),
                y: origin.y + v[1] * (i + 1),
                z: origin.z + v[2] * (i + 1),
            };
            let state = state_at(p.x, p.y, p.z);
            let nm = state_name(state);
            if !is_air(state) && nm != NM_WATER && nm != name_idx {
                break;
            }
            if place_if_possible(name_idx, &p, state, &pd[..pn], can_off, can_n) {
                return true;
            }
            i += 1;
        }
        si += 1;
    }
    false
}

// ---- vines -----------------------------------------------------------------
unsafe fn eval_vines(origin: &Pos) -> bool {
    if !is_air(state_at(origin.x, origin.y, origin.z)) {
        return false;
    }
    // direction order: down, up, north, south, west, east; down is skipped
    let order: [i32; 6] = [1, 0, 2, 3, 4, 5];
    let mut i = 0;
    while i < 6 {
        let d = order[i];
        i += 1;
        if d == 1 {
            continue;
        }
        let v = DIR_VEC[d as usize];
        if !is_solid(state_at(origin.x + v[0], origin.y + v[1], origin.z + v[2])) {
            continue;
        }
        let mut index = 0i32;
        let bid = block_by_name(NM_VINE);
        let min = block_field(bid, 1);
        let np = block_field(bid, 4);
        let poff = block_field(bid, 5) as usize;
        let mut pi = 0i32;
        while pi < np {
            let p = poff + pi as usize;
            let pname = prop_field(p, 0);
            let mut stride = 1i32;
            let mut j = pi + 1;
            while j < np {
                stride *= prop_field(poff + j as usize, 2);
                j += 1;
            }
            let face = match d {
                0 => NM_UP,
                2 => NM_NORTH,
                3 => NM_SOUTH,
                4 => NM_WEST,
                _ => NM_EAST,
            };
            let pos = if pname == face { 0 } else { 1 };
            index += pos * stride;
            pi += 1;
        }
        set_state(origin.x, origin.y, origin.z, min + index);
        return true;
    }
    false
}

// ---- vegetation patch ------------------------------------------------------
static mut PATCH_SEEN: [i32; 4096] = [0; 4096];
static mut PATCH_PTS: [Pos; 512] = [Pos { x: 0, y: 0, z: 0 }; 512];

unsafe fn patch_seen(key: i32) -> bool {
    let cap = 4096usize;
    let h = ((key as u32).wrapping_mul(0x9E3779B1) >> 20) as usize;
    let mut i = h;
    loop {
        if PATCH_SEEN[i] == 0 {
            return false;
        }
        if PATCH_SEEN[i] == key + 1 {
            return true;
        }
        i = (i + 1) & (cap - 1);
    }
}
unsafe fn patch_add(key: i32) {
    let cap = 4096usize;
    let h = ((key as u32).wrapping_mul(0x9E3779B1) >> 20) as usize;
    let mut i = h;
    loop {
        if PATCH_SEEN[i] == 0 {
            PATCH_SEEN[i] = key + 1;
            return;
        }
        if PATCH_SEEN[i] == key + 1 {
            return;
        }
        i = (i + 1) & (cap - 1);
    }
}

/// Java HashSet<BlockPos> iteration order (same as javaHashSetOrder263).
unsafe fn java_hash_order(n: usize) -> [Pos; 512] {
    let mut out = [Pos { x: 0, y: 0, z: 0 }; 512];
    if n < 2 {
        let mut i = 0;
        while i < n {
            out[i] = PATCH_PTS[i];
            i += 1;
        }
        return out;
    }
    let mut cap = 16usize;
    while n > cap * 3 / 4 {
        cap *= 2;
    }
    let mut keys = [0i32; 512];
    let mut i = 0;
    while i < n {
        let p = &PATCH_PTS[i];
        let h = (p.y.wrapping_add(p.z.wrapping_mul(31))).wrapping_mul(31).wrapping_add(p.x);
        keys[i] = (h ^ ((h as u32) >> 16) as i32) & ((cap - 1) as i32);
        i += 1;
    }
    // insertion sort (stable) by key
    out[0] = PATCH_PTS[0];
    let mut i = 1;
    while i < n {
        let kp = keys[i];
        let pp = PATCH_PTS[i];
        let mut j = i;
        while j > 0 && keys[j - 1] > kp {
            keys[j] = keys[j - 1];
            out[j] = out[j - 1];
            j -= 1;
        }
        keys[j] = kp;
        out[j] = pp;
        i += 1;
    }
    out
}

unsafe fn eval_vegpatch(node: i32, origin: &Pos) -> bool {
    let ceiling = nf(node, 11) & 1 != 0;
    let waterlogged = nf(node, 11) & 2 != 0;
    let dir_in: i32 = if ceiling { 1 } else { -1 };
    let dir_out: i32 = -dir_in;
    let vertical_range = nf(node, 2);
    let extra_edge = dbl(nf(node, 3));
    let extra_bottom = dbl(nf(node, 4));
    let depth_provider = nf(node, 5);
    let ground_provider = nf(node, 6);
    let repl_off = nf(node, 7);
    let repl_n = nf(node, 8);
    let veg_chance = dbl(nf(node, 9));
    let nested = nf(node, 10);

    let x_radius = eval_int(nf(node, 1), &mut RNG) + 1;
    let z_radius = eval_int(nf(node, 1), &mut RNG) + 1;

    let mut i = 0;
    while i < PATCH_SEEN.len() {
        PATCH_SEEN[i] = 0;
        i += 1;
    }
    let mut n_pts = 0usize;
    let mut dx = -x_radius;
    while dx <= x_radius {
        let is_x_edge = dx == -x_radius || dx == x_radius;
        let mut dz = -z_radius;
        while dz <= z_radius {
            let is_z_edge = dz == -z_radius || dz == z_radius;
            let is_edge = is_x_edge || is_z_edge;
            let is_corner = is_x_edge && is_z_edge;
            let is_edge_not_corner = is_edge && !is_corner;
            if is_corner || (is_edge_not_corner && (extra_edge == 0.0 || RNG.next_float() > extra_edge)) {
                dz += 1;
                continue;
            }
            let px = origin.x + dx;
            let mut py = origin.y;
            let mut pz = origin.z + dz;
            let mut off = 0;
            while is_air(state_at(px, py, pz)) && off < vertical_range {
                py += dir_in;
                off += 1;
            }
            off = 0;
            while !is_air(state_at(px, py, pz)) && off < vertical_range {
                py += dir_out;
                off += 1;
            }
            let by = py + dir_in;
            if !is_air(state_at(px, py, pz)) {
                dz += 1;
                continue;
            }
            if !is_solid(state_at(px, by, pz)) {
                dz += 1;
                continue;
            }
            let mut depth = eval_int(depth_provider, &mut RNG);
            if extra_bottom > 0.0 && RNG.next_float() < extra_bottom {
                depth += 1;
            }
            let mut gy = by;
            let mut ok = true;
            let mut k = 0;
            while k < depth {
                let state_to_place = eval_state_provider(ground_provider, &mut RNG, px, gy, pz);
                let below_state = state_at(px, gy, pz);
                if state_to_place >= 0 && state_block(state_to_place) == state_block(below_state) {
                    k += 1;
                    continue;
                }
                if !name_in_list(below_state, repl_off, repl_n) {
                    ok = k != 0;
                    break;
                }
                set_state(px, gy, pz, state_to_place);
                gy += dir_in;
                k += 1;
            }
            if !ok {
                dz += 1;
                continue;
            }
            let key = px.wrapping_mul(73856093) ^ by.wrapping_mul(19349663) ^ pz.wrapping_mul(83492791);
            if !patch_seen(key) {
                patch_add(key);
                if n_pts < 512 {
                    PATCH_PTS[n_pts] = Pos { x: px, y: by, z: pz };
                    n_pts += 1;
                }
            }
            dz += 1;
        }
        dx += 1;
    }
    let mut ordered = java_hash_order(n_pts);
    let mut n2 = n_pts;
    if waterlogged {
        let mut kept = [Pos { x: 0, y: 0, z: 0 }; 512];
        let mut kn = 0usize;
        let mut i = 0;
        while i < n2 {
            let p = ordered[i];
            let mut exposed = false;
            let dirs: [i32; 5] = [2, 5, 3, 4, 1];
            let mut k = 0;
            while k < 5 {
                let v = DIR_VEC[dirs[k] as usize];
                if !is_solid(state_at(p.x + v[0], p.y + v[1], p.z + v[2])) {
                    exposed = true;
                    break;
                }
                k += 1;
            }
            if !exposed {
                kept[kn] = p;
                kn += 1;
            }
            i += 1;
        }
        let mut i = 0;
        while i < kn {
            PATCH_PTS[i] = kept[i];
            i += 1;
        }
        ordered = java_hash_order(kn);
        n2 = kn;
        let water = SCALARS[SC_WATER];
        let mut i = 0;
        while i < n2 {
            let p = ordered[i];
            set_state(p.x, p.y, p.z, water);
            i += 1;
        }
    }
    let mut i = 0;
    while i < n2 {
        let p = Pos { x: ordered[i].x, y: ordered[i].y, z: ordered[i].z };
        i += 1;
        if !(veg_chance > 0.0) || !(RNG.next_float() < veg_chance) {
            continue;
        }
        let base = if waterlogged { move_pos(&p, 1, 1) } else { p };
        let target = move_pos(&base, if ceiling { 1 } else { 0 }, 1);
        let ok = place_nested(nested, target);
        if ok && waterlogged {
            let placed = state_at(p.x, p.y, p.z);
            let bid = state_block(placed);
            if block_has_prop(bid, NM_WATERLOGGED) {
                let s = state_with_prop(placed, NM_WATERLOGGED, NM_TRUE);
                set_state(p.x, p.y, p.z, s);
            }
        }
    }
    n_pts > 0
}

// ---- spring ----------------------------------------------------------------
unsafe fn eval_spring(node: i32, origin: &Pos) -> bool {
    let valid_off = nf(node, 1);
    let valid_n = nf(node, 2);
    let state_provider = nf(node, 3);
    let requires_below = nf(node, 4) != 0;
    let rock_count = nf(node, 5);
    let hole_count = nf(node, 6);
    let valid_at = |x: i32, y: i32, z: i32| -> bool {
        let s = state_at(x, y, z);
        name_in_list(s, valid_off, valid_n)
    };
    if !valid_at(origin.x, origin.y + 1, origin.z) {
        return false;
    }
    if requires_below && !valid_at(origin.x, origin.y - 1, origin.z) {
        return false;
    }
    let current = state_at(origin.x, origin.y, origin.z);
    if !is_air(current) && !valid_at(origin.x, origin.y, origin.z) {
        return false;
    }
    let dirs: [[i32; 3]; 5] = [[-1, 0, 0], [1, 0, 0], [0, 0, -1], [0, 0, 1], [0, -1, 0]];
    let mut rocks = 0;
    let mut holes = 0;
    let mut i = 0;
    while i < 5 {
        let d = dirs[i];
        if valid_at(origin.x + d[0], origin.y + d[1], origin.z + d[2]) {
            rocks += 1;
        }
        if is_air(state_at(origin.x + d[0], origin.y + d[1], origin.z + d[2])) {
            holes += 1;
        }
        i += 1;
    }
    if rocks != rock_count || holes != hole_count {
        return false;
    }
    let state = eval_state_provider(state_provider, &mut RNG, origin.x, origin.y, origin.z);
    set_state(origin.x, origin.y, origin.z, state);
    true
}

// ---- underwater magma ------------------------------------------------------
unsafe fn eval_magma(node: i32, origin: &Pos) -> bool {
    let range = nf(node, 1);
    let radius = nf(node, 2);
    let probability = dbl(nf(node, 3)) as f32 as f64;
    if fluid_of(state_at(origin.x, origin.y, origin.z)) != 1 {
        return false;
    }
    let mut y = origin.y;
    let mut i = 1;
    while i < range && fluid_of(state_at(origin.x, y, origin.z)) == 1 {
        y -= 1;
        i += 1;
    }
    if fluid_of(state_at(origin.x, y, origin.z)) == 1 {
        return false;
    }
    let floor_y = y;
    let fx = origin.x;
    let fz = origin.z;
    let mut placed_any = false;
    let mut z = fz - radius;
    while z <= fz + radius {
        let mut yy = floor_y - radius;
        while yy <= floor_y + radius {
            let mut x = fx - radius;
            while x <= fx + radius {
                if !(RNG.next_float() < probability) {
                    x += 1;
                    continue;
                }
                if fluid_of(state_at(x, yy, z)) != 0 {
                    x += 1;
                    continue;
                }
                if !is_solid(state_at(x, yy - 1, z)) {
                    x += 1;
                    continue;
                }
                let mut visible = false;
                let n4: [(i32, i32); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];
                let mut k = 0;
                while k < 4 {
                    if !is_solid(state_at(x + n4[k].0, yy, z + n4[k].1)) {
                        visible = true;
                        break;
                    }
                    k += 1;
                }
                if visible {
                    x += 1;
                    continue;
                }
                set_state(x, yy, z, SCALARS[SC_MAGMA]);
                placed_any = true;
                x += 1;
            }
            yy += 1;
        }
        z += 1;
    }
    placed_any
}

// ---------------------------------------------------------------------------
// setup / exports
// ---------------------------------------------------------------------------
#[no_mangle]
pub extern "C" fn features26_version() -> i32 {
    1
}

/// Parse the feature table file, point the world at the 3x3 volume and upload
/// the biome-name string index array.
///
/// `biome_names`: i32 per biome id, the string index of the biome's name (or
/// -1). The bridge fills it from the table's string list.
#[no_mangle]
pub extern "C" fn features26_setup(
    bin: i32,
    bin_len: i32,
    blocks: i32,
    biomes: i32,
    dirty: i32,
    zoom_lo: i32,
    zoom_hi: i32,
    min_y: i32,
    height: i32,
    sea: i32,
    biome_names: i32,
    sin_ptr: i32,
) -> i32 {
    unsafe {
        let p = as_ptr(bin);
        let len = bin_len as usize;
        if len < 32 {
            return -1;
        }
        if ld_u8(p) != b'F' || ld_u8(p + 1) != b'2' || ld_u8(p + 2) != b'6' || ld_u8(p + 3) != b'3' {
            return -2;
        }
        if ld_u32(p + 4) != 1 {
            return -3;
        }
        let mut q = p + 8;
        let nscalars = ld_u32(q) as usize;
        q += 4;
        if nscalars > 16 {
            return -4;
        }
        let mut i = 0;
        while i < nscalars {
            SCALARS[i] = ld_i32(q + i * 4);
            i += 1;
        }
        q += nscalars * 4;
        let nstr = ld_u32(q) as usize;
        q += 4;
        if nstr > MAX_STRINGS {
            return -5;
        }
        NSTR = nstr;
        let mut i = 0;
        while i < nstr {
            let l = ld_u32(q) as usize;
            q += 4;
            STR_OFF[i] = q;
            STR_LEN[i] = l as u32;
            q += l;
            i += 1;
        }
        let nstates = ld_u32(q) as usize;
        q += 4;
        T_NSTATES = nstates as i32;
        T_STATE_BLOCK = q;
        q += nstates * 2;
        let nblocks = ld_u32(q) as usize;
        q += 4;
        T_BLOCK_N = nblocks as i32;
        T_BLOCKS = q;
        q += nblocks * 24;
        let nprops = ld_u32(q) as usize;
        q += 4;
        T_PROPS = q;
        q += nprops * 16;
        let npv = ld_u32(q) as usize;
        q += 4;
        T_PROP_VALUES = q;
        q += npv * 4;
        let nsf = ld_u32(q) as usize;
        q += 4;
        T_STATE_FLAGS = q;
        q += nsf;
        let nhf = ld_u32(q) as usize;
        q += 4;
        T_HM_FLAGS = q;
        q += nhf;
        T_TAG_WORDS = ld_u32(q) as i32;
        q += 4;
        T_TAG_MASK = q;
        q += nstates * (T_TAG_WORDS as usize) * 4;
        T_TAG_N = ld_u32(q) as i32;
        q += 4;
        T_TAG_NAMES = q;
        q += (T_TAG_N as usize) * 4;
        let nprov = ld_u32(q) as usize;
        q += 4;
        q += nprov * 8;
        let nn = ld_u32(q) as usize;
        q += 4;
        if nn > MAX_NODES {
            return -6;
        }
        T_NODES = q;
        q += nn * 48;
        let nd = ld_u32(q) as usize;
        q += 4;
        if nd > MAX_DOUBLES {
            return -7;
        }
        T_DOUBLES = q;
        q += nd * 8;
        let ni = ld_u32(q) as usize;
        q += 4;
        if ni > MAX_INTS {
            return -8;
        }
        T_INTS = q;
        q += ni * 4;
        let np = ld_u32(q) as usize;
        q += 4;
        if np > MAX_PLACED {
            return -9;
        }
        let mut i = 0;
        while i < np {
            T_PLACED_ARR[i] = PlacedEntry {
                feature: ld_i32(q),
                mod_off: ld_i32(q + 4),
                mod_count: ld_i32(q + 8),
                flags: ld_i32(q + 12),
            };
            q += 16;
            i += 1;
        }
        let nrows = ld_u32(q) as usize;
        q += 4;
        T_NBIOME_WORDS = ld_u32(q) as i32;
        q += 4;
        T_NBIOME_ROW_IDS = ld_u32(q) as i32;
        q += 4;
        T_BIOME_ROW_IDS = q;
        q += (T_NBIOME_ROW_IDS as usize) * 4;
        T_BIOME_ROWS = q;
        let _ = nrows;

        W_BLOCKS = as_ptr(blocks);
        W_BIOMES = as_ptr(biomes);
        W_DIRTY = as_ptr(dirty);
        W_ZOOM_LO = zoom_lo;
        W_ZOOM_HI = zoom_hi;
        W_MIN_Y = min_y;
        W_HEIGHT = height;
        W_SEA = sea;
        T_BIOME_NAME = as_ptr(biome_names);
        if sin_ptr != 0 {
            terrain::set_sin_table(as_ptr(sin_ptr));
        }

        // reset heightmaps and slot state
        let mut i = 0;
        while i < HM_OK.len() {
            HM_OK[i] = 0;
            i += 1;
        }
        let mut i = 0;
        while i < NCH {
            SLOT_MODE[i] = 0;
            i += 1;
        }
        MISS_MASK = 0;

        // resolve block / property names the runtime switches on
        NM_AIR = find_str("air");
        NM_SEAGRASS = find_str("seagrass");
        NM_TALL_SEAGRASS = find_str("tall_seagrass");
        NM_MOSS_CARPET = find_str("moss_carpet");
        NM_PALE_MOSS_CARPET = find_str("pale_moss_carpet");
        NM_SMALL_DRIPLEAF = find_str("small_dripleaf");
        NM_SHORT_GRASS = find_str("short_grass");
        NM_TALL_GRASS = find_str("tall_grass");
        NM_FERN = find_str("fern");
        NM_LARGE_FERN = find_str("large_fern");
        NM_AZALEA = find_str("azalea");
        NM_FLOWERING_AZALEA = find_str("flowering_azalea");
        NM_BUSH = find_str("bush");
        NM_FIREFLY_BUSH = find_str("firefly_bush");
        NM_DANDELION = find_str("dandelion");
        NM_POPPY = find_str("poppy");
        NM_BLUE_ORCHID = find_str("blue_orchid");
        NM_ALLIUM = find_str("allium");
        NM_AZURE_BLUET = find_str("azure_bluet");
        NM_RED_TULIP = find_str("red_tulip");
        NM_ORANGE_TULIP = find_str("orange_tulip");
        NM_WHITE_TULIP = find_str("white_tulip");
        NM_PINK_TULIP = find_str("pink_tulip");
        NM_OXEYE_DAISY = find_str("oxeye_daisy");
        NM_CORNFLOWER = find_str("cornflower");
        NM_LILY = find_str("lily_of_the_valley");
        NM_WITHER_ROSE = find_str("wither_rose");
        NM_TORCHFLOWER = find_str("torchflower");
        NM_OPEN_EYEBLOSSOM = find_str("open_eyeblossom");
        NM_CLOSED_EYEBLOSSOM = find_str("closed_eyeblossom");
        NM_BROWN_MUSHROOM = find_str("brown_mushroom");
        NM_RED_MUSHROOM = find_str("red_mushroom");
        NM_MANGROVE_PROPAGULE = find_str("mangrove_propagule");
        NM_SUGAR_CANE = find_str("sugar_cane");
        NM_FROSTED_ICE = find_str("frosted_ice");
        NM_WATER = find_str("water");
        NM_VINE = find_str("vine");
        let names = [
            "tall_seagrass", "tall_grass", "large_fern", "sunflower", "lilac", "rose_bush",
            "peony", "small_dripleaf", "pitcher_plant", "tall_dry_grass", "pale_hanging_moss", "cave_vines",
        ];
        let mut i = 0;
        while i < 12 {
            DOUBLE_PLANTS[i] = find_str(names[i]);
            i += 1;
        }
        NM_WATERLOGGED = find_str("waterlogged");
        NM_UP = find_str("up");
        NM_DOWN = find_str("down");
        NM_NORTH = find_str("north");
        NM_SOUTH = find_str("south");
        NM_WEST = find_str("west");
        NM_EAST = find_str("east");
        NM_HALF = find_str("half");
        NM_TRUE = find_str("true");
        NM_FALSE = find_str("false");
        NM_UPPER = find_str("upper");
    }
    0
}

#[no_mangle]
pub extern "C" fn features26_hm_ok_ptr() -> i32 {
    unsafe { HM_OK.as_ptr() as i32 }
}
#[no_mangle]
pub extern "C" fn features26_hm_vals_ptr() -> i32 {
    unsafe { HM_VALS.as_ptr() as i32 }
}

#[no_mangle]
pub extern "C" fn features26_sin_ptr() -> i32 {
    terrain::sin_table_ptr() as i32
}

/// Reset the heightmap caches (a new JS decoration world).
#[no_mangle]
pub extern "C" fn features26_begin() {
    unsafe {
        let mut i = 0;
        while i < HM_OK.len() {
            HM_OK[i] = 0;
            i += 1;
        }
        let mut i = 0;
        while i < DIRTY_N {
            st_u8(W_DIRTY + i, 0);
            SLOT_MODE[i] = 0;
            i += 1;
        }
        MISS_MASK = 0;
        WRITES = 0;
    }
}

/// Accepted block writes since features26_begin (profiling only; the JS
/// profiler counts one write per setState call, so the core does too).
#[no_mangle]
pub extern "C" fn features26_writes() -> i32 {
    unsafe { WRITES }
}

const DIRTY_N: usize = 25;

/// Set the load state of one volume slot (0 unknown, 1 loaded, 2 absent).
#[no_mangle]
pub extern "C" fn features26_slot(ci: i32, mode: i32) {
    unsafe {
        if ci >= 0 && (ci as usize) < NCH {
            SLOT_MODE[ci as usize] = mode as u8;
            if mode != 0 {
                MISS_MASK &= !(1 << ci);
            }
        }
    }
}

/// Bitmask of slots that were read while not loaded during the last call.
#[no_mangle]
pub extern "C" fn features26_miss_mask() -> i32 {
    unsafe { MISS_MASK }
}

/// The JS side wrote blocks in a chunk: clear its FINAL heightmap cache (the
/// same invalidation the JS world does on setState).
#[no_mangle]
pub extern "C" fn features26_sync_in(chunk_idx: i32) {
    unsafe {
        if chunk_idx < 0 || chunk_idx >= NCH as i32 {
            return;
        }
        let ci = chunk_idx as usize;
        let mut ti = 2;
        while ti <= 5 {
            let mut col = 0;
            while col < 256 {
                HM_OK[ci * 6 * 256 + ti * 256 + col] = 0;
                col += 1;
            }
            ti += 1;
        }
    }
}

/// Run one placed feature of chunk (cx, cz) at origin (ox, oy, oz).
/// Returns 0 when it ran, 1 when the table has no such placed feature.
#[no_mangle]
pub extern "C" fn features26_chunk(
    seed_lo: i32,
    seed_hi: i32,
    cx: i32,
    cz: i32,
    placed_idx: i32,
    ox: i32,
    oy: i32,
    oz: i32,
) -> i32 {
    unsafe {
        if placed_idx < 0 || placed_idx >= MAX_PLACED as i32 {
            return 1;
        }
        let seed = (((seed_hi as u32 as u64) << 32) | (seed_lo as u32 as u64)) as u64;
        RNG = FRng::seeded(seed);
        W_CX = cx;
        W_CZ = cz;
        CUR_PLACED = placed_idx;
        MISS_MASK = 0;
        place_with_feature(placed_idx, Pos { x: ox, y: oy, z: oz });
        0
    }
}

/// Bitmask of chunks written since the last call (bit ci = chunk index).
#[no_mangle]
pub extern "C" fn features26_dirty() -> i32 {
    unsafe {
        let mut m = 0;
        let mut i = 0usize;
        while i < NCH {
            if ld_u8(W_DIRTY + i) != 0 {
                m |= 1 << i;
            }
            i += 1;
        }
        m
    }
}

#[no_mangle]
pub extern "C" fn features26_clear_dirty() {
    unsafe {
        let mut i = 0usize;
        while i < NCH {
            st_u8(W_DIRTY + i, 0);
            i += 1;
        }
    }
}

// helpers used across the module
pub(crate) unsafe fn bedrock_name() -> i32 {
    find_str("bedrock")
}
