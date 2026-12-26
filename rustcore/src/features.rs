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
const MAX_NODES: usize = 65536;
const MAX_DOUBLES: usize = 65536;
const MAX_INTS: usize = 524288;
const MAX_PLACED: usize = 4096;
const MAX_STRINGS: usize = 32768;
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
pub(crate) static mut T_TAG_N: i32 = 0;
pub(crate) static mut T_TAG_NAMES: usize = 0;
static mut T_STATE_BLOCK: usize = 0;
static mut T_BLOCKS: usize = 0; // block schema records, 6 x u32 each
static mut T_PROPS: usize = 0; // 4 x u32 each
pub(crate) static mut T_PROP_VALUES: usize = 0;
pub(crate) static mut T_BLOCK_N: i32 = 0;
static mut T_NSTATES: i32 = 0;
static mut T_BIOME_ROWS: usize = 0;
static mut T_BIOME_ROW_IDS: usize = 0;
static mut T_NBIOME_WORDS: i32 = 0;
static mut T_NBIOME_ROW_IDS: i32 = 0;
pub(crate) static mut T_NBIOME_TEMPS: i32 = 0;
pub(crate) static mut T_BIOME_TEMPS: usize = 0;
pub(crate) static mut T_BIOME_FROZEN: usize = 0;
static mut T_PLACED_ARR: [PlacedEntry; MAX_PLACED] = [PlacedEntry { feature: -1, mod_off: 0, mod_count: 0, flags: 0 }; MAX_PLACED];

// Block-entity records emitted by Rust template/fossil features (for example
// the desert well's suspicious sand loot). The JS bridge reads the array
// after each features26_chunk call and forwards each record to the feature
// world.
#[repr(C)]
#[derive(Clone, Copy)]
pub(crate) struct FeatureRecord {
    pub x: i32,
    pub y: i32,
    pub z: i32,
    pub block_str: i32,
    pub nbt_kind: i32,
    pub loot_str: i32,
    pub seed_lo: u32,
    pub seed_hi: u32,
}
const MAX_FEATURE_RECORDS: usize = 64;
static mut FEATURE_RECORDS: [FeatureRecord; MAX_FEATURE_RECORDS] = [FeatureRecord {
    x: 0, y: 0, z: 0, block_str: -1, nbt_kind: 0, loot_str: -1, seed_lo: 0, seed_hi: 0,
}; MAX_FEATURE_RECORDS];
static mut FEATURE_RECORD_N: i32 = 0;

pub(crate) unsafe fn feature_record_clear() {
    FEATURE_RECORD_N = 0;
}

pub(crate) unsafe fn feature_record_push(rec: FeatureRecord) {
    if FEATURE_RECORD_N < MAX_FEATURE_RECORDS as i32 {
        FEATURE_RECORDS[FEATURE_RECORD_N as usize] = rec;
        FEATURE_RECORD_N += 1;
    }
}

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
const TAG_REPLACEABLE_BY_TREES: i32 = 8;
const TAG_LOGS: i32 = 9;
const TAG_LEAVES: i32 = 10;
const TAG_PREVENTS_LEAF_DECAY: i32 = 11;
const TAG_REPLACEABLE_BY_MUSHROOMS: i32 = 12;
const TAG_FEATURES_CANNOT_REPLACE: i32 = 13;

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
static mut NM_PERSISTENT: i32 = -1;
static mut NM_DISTANCE: i32 = -1;
static mut NM_BEE_NEST: i32 = -1;
static mut NM_COCOA: i32 = -1;
static mut NM_AGE: i32 = -1;
static mut NM_FACING: i32 = -1;
static mut NM_SHELF_MUSHROOM: i32 = -1;
static mut NM_COBBLESTONE: i32 = -1;
static mut NM_MOSSY_COBBLESTONE: i32 = -1;
static mut NM_CHEST: i32 = -1;
static mut NM_SPAWNER: i32 = -1;
static mut NM_AXIS: i32 = -1;
static mut NM_X: i32 = -1;
static mut NM_Y: i32 = -1;
static mut NM_Z: i32 = -1;
static mut W_SEED_LO: i32 = 0;
static mut W_SEED_HI: i32 = 0;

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
        if bound & (bound - 1) == 0 {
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

pub(crate) unsafe fn simplex_get(xin0: f64, yin0: f64) -> f32 {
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
pub(crate) unsafe fn state_at(x: i32, y: i32, z: i32) -> i32 {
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
pub(crate) unsafe fn in_world(x: i32, z: i32) -> bool {
    let ci = chunk_index(x, z);
    ci >= 0 && SLOT_MODE[ci as usize] == 1
}

#[inline(always)]
pub(crate) unsafe fn ensure_can_write(x: i32, y: i32, z: i32) -> bool {
    y >= W_MIN_Y && y < W_MIN_Y + W_HEIGHT && in_world(x, z)
}

pub(crate) unsafe fn set_state(x: i32, y: i32, z: i32, state: i32) -> bool {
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
pub(crate) unsafe fn is_air(state: i32) -> bool {
    if state < 0 || state >= T_NSTATES {
        return true;
    }
    (ld_u8(T_STATE_FLAGS + state as usize) & 1) != 0
}
#[inline(always)]
pub(crate) unsafe fn is_solid(state: i32) -> bool {
    if state < 0 || state >= T_NSTATES {
        return false;
    }
    (ld_u8(T_STATE_FLAGS + state as usize) & 2) != 0
}
#[inline(always)]
pub(crate) unsafe fn blocks_motion(state: i32) -> bool {
    if state < 0 || state >= T_NSTATES {
        return false;
    }
    (ld_u8(T_STATE_FLAGS + state as usize) & 4) != 0
}
#[inline(always)]
pub(crate) unsafe fn fluid_of(state: i32) -> i32 {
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
pub(crate) unsafe fn is_solid_render(state: i32) -> bool {
    if state < 0 || state >= T_NSTATES {
        return false;
    }
    (ld_u8(T_STATE_FLAGS + state as usize) & 64) != 0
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
pub(crate) unsafe fn state_block(state: i32) -> i32 {
    ld_u16(T_STATE_BLOCK + (state as usize) * 2) as i32
}
#[inline(always)]
pub(crate) unsafe fn block_field(bid: i32, f: usize) -> i32 {
    ld_u32(T_BLOCKS + (bid as usize) * 24 + f * 4) as i32
}
#[inline(always)]
pub(crate) unsafe fn block_name(bid: i32) -> i32 {
    block_field(bid, 0)
}
#[inline(always)]
pub(crate) unsafe fn state_name(state: i32) -> i32 {
    block_name(state_block(state))
}
#[inline(always)]
pub(crate) unsafe fn prop_field(pi: usize, f: usize) -> i32 {
    ld_u32(T_PROPS + pi * 16 + f * 4) as i32
}
pub(crate) unsafe fn str_bytes(i: i32) -> &'static [u8] {
    if i < 0 || (i as usize) >= NSTR {
        return b"";
    }
    core::slice::from_raw_parts(STR_OFF[i as usize] as *const u8, STR_LEN[i as usize] as usize)
}
pub(crate) unsafe fn str_is(i: i32, s: &str) -> bool {
    str_bytes(i) == s.as_bytes()
}
pub(crate) unsafe fn find_str(s: &str) -> i32 {
    let mut i = 0;
    while i < NSTR {
        if str_bytes(i as i32) == s.as_bytes() {
            return i as i32;
        }
        i += 1;
    }
    -1
}
pub(crate) unsafe fn name_ends_with(name: i32, suffix: &str) -> bool {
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

pub(crate) unsafe fn block_by_name(name_idx: i32) -> i32 {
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
pub(crate) unsafe fn state_tag(state: i32, tag: i32) -> bool {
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
pub(crate) unsafe fn state_with(name_idx: i32, props: &[(i32, i32)]) -> i32 {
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
pub(crate) unsafe fn state_with_prop(state: i32, prop_name: i32, value_str: i32) -> i32 {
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
pub(crate) unsafe fn state_prop_value(state: i32, prop_name: i32) -> i32 {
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

pub(crate) unsafe fn block_has_prop(bid: i32, prop_name: i32) -> bool {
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
pub(crate) unsafe fn height_at(x: i32, z: i32, ty: i32) -> i32 {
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
pub(crate) unsafe fn biome_id_at_quart(qx: i32, qy: i32, qz: i32) -> i32 {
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

pub(crate) unsafe fn biome_id_at_fuzzed(x: i32, y: i32, z: i32) -> i32 {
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

pub(crate) unsafe fn biome_has_feature(biome: i32, placed: i32) -> bool {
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
pub(crate) unsafe fn nf(node: i32, f: usize) -> i32 {
    ld_i32(T_NODES + ((node as usize) * 12 + f) * 4)
}
#[inline(always)]
pub(crate) unsafe fn node_kind(node: i32) -> i32 {
    nf(node, 0)
}
#[inline(always)]
pub(crate) unsafe fn int_at(off: i32, i: i32) -> i32 {
    ld_i32(T_INTS + ((off + i) as usize) * 4)
}
#[inline(always)]
pub(crate) unsafe fn dbl(i: i32) -> f64 {
    ld_f64(T_DOUBLES + (i as usize) * 8)
}

// node kinds (mirror tools/build-feature-tables.mjs)
const K_INT_CONST: i32 = 1;
const K_INT_UNIFORM: i32 = 2;
const K_INT_BIASED: i32 = 3;
const K_INT_VBIASED: i32 = 4;
const K_INT_TRAPEZOID: i32 = 5;
const K_INT_CLAMPED: i32 = 6;
const K_INT_CLAMPED_NORMAL: i32 = 7;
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
const K_F_GAP: i32 = 160;
const K_STATE_GAP: i32 = 177;
const K_PRED_GAP: i32 = 178;
const K_MOD_RANDOM_CHANCE: i32 = 179;
const K_MOD_RANDOMLY_SELECTED: i32 = 180;
const K_MOD_CUBOID: i32 = 181;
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
pub(crate) unsafe fn eval_int(node: i32, rng: &mut FRng) -> i32 {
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
        K_INT_CLAMPED_NORMAL => {
            let lo = nf(node, 2);
            let hi = nf(node, 3);
            let mean = dbl(nf(node, 4));
            let dev = dbl(nf(node, 5));
            let mut u1 = rng.next_double();
            if u1 < 1e-12 { u1 = 1e-12; }
            let u2 = rng.next_double();
            let z = (-2.0 * u1.ln()).sqrt() * (2.0 * core::f64::consts::PI * u2).cos();
            let v = mean + z * dev;
            let r = (v + 0.5).floor() as i32;
            if r < lo { lo } else if r > hi { hi } else { r }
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
pub(crate) unsafe fn eval_state_provider(node: i32, rng: &mut FRng, x: i32, y: i32, z: i32) -> i32 {
    match node_kind(node) {
        K_STATE_GAP => crate::features_gap::j_eval_provider(nf(node, 1), x, y, z),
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
pub(crate) unsafe fn with_int_property(state: i32, prop_name: i32, value: i32) -> i32 {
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

pub(crate) unsafe fn test_rule(node: i32, state: i32, x: i32, y: i32, z: i32) -> bool {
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

pub(crate) unsafe fn test_block_predicate(node: i32, x: i32, y: i32, z: i32) -> bool {
    if node < 0 {
        return true;
    }
    // BlockPredicate.offset: the predicate reads the world at pos + offset.
    // The combinator children (all_of/any_of/not) are tested with the
    // un-offset position and apply their own offset, as in Java.
    if node_kind(node) == K_PRED_GAP {
        return crate::features_gap::j_eval_predicate(nf(node, 1), x, y, z);
    }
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
            let off = nf(node, 1);
            let n = nf(node, 2);
            let mut i = 0;
            while i < n {
                let idx = int_at(off, i * 2 + 1);
                if f == 0 && str_is(idx, "empty") {
                    return true;
                }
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
pub(crate) unsafe fn biome_name_of(biome: i32) -> i32 {
    if biome < 0 || T_BIOME_NAME == 0 {
        return -1;
    }
    ld_i32(T_BIOME_NAME + (biome as usize) * 4)
}

// ---- canSurvive ------------------------------------------------------------
pub(crate) unsafe fn can_survive(state: i32, x: i32, y: i32, z: i32) -> bool {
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
pub(crate) struct Pos {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) z: i32,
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
        K_MOD_RANDOM_CHANCE => {
            if RNG.next_float() < dbl(nf(node, 1)) {
                out_push(pos.x, pos.y, pos.z);
            }
        }
        K_MOD_RANDOMLY_SELECTED => {
            let off = nf(node, 1);
            let n = nf(node, 2);
            if n > 0 {
                let pick = int_at(off, RNG.next_int_bound(n));
                modify_once(pick, pos);
            }
        }
        K_MOD_CUBOID => {
            let xz = eval_int(nf(node, 1), &mut RNG);
            let ys = eval_int(nf(node, 2), &mut RNG);
            let edges = nf(node, 3) != 0;
            let interior = nf(node, 4) != 0;
            let hx = (xz - 1) / 2;
            let hy = (ys - 1) / 2;
            let mut dy = -hy;
            while dy <= hy {
                let mut dz = -hx;
                while dz <= hx {
                    let mut dx = -hx;
                    while dx <= hx {
                        let ex = if dx == -hx || dx == hx { 1 } else { 0 };
                        let ey = if dy == -hy || dy == hy { 1 } else { 0 };
                        let ez = if dz == -hx || dz == hx { 1 } else { 0 };
                        let on_edge = (ex + ey + ez) >= 2;
                        let on_face = (ex + ey + ez) == 1;
                        let inside = (ex + ey + ez) == 0;
                        if on_face || (on_edge && edges) || (inside && interior) {
                            out_push(pos.x + dx, pos.y + dy, pos.z + dz);
                        }
                        dx += 1;
                    }
                    dz += 1;
                }
                dy += 1;
            }
        }
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// features
// ---------------------------------------------------------------------------
pub(crate) unsafe fn place_with_feature(placed_idx: i32, origin: Pos) -> bool {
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

const K_F_TREE: i32 = 68;
const K_F_LAKE: i32 = 69;
const K_F_FALLEN: i32 = 70;
const K_F_HUGE_MUSHROOM: i32 = 71;
const K_F_MONSTER_ROOM: i32 = 72;
const K_F_GEODE: i32 = 73;
const K_F_NOOP: i32 = 74;
const K_TRUNK_STRAIGHT: i32 = 80;
const K_TRUNK_FORKING: i32 = 81;
const K_TRUNK_GIANT: i32 = 82;
const K_TRUNK_MEGA_JUNGLE: i32 = 83;
const K_TRUNK_DARK_OAK: i32 = 84;
const K_TRUNK_FANCY: i32 = 85;
const K_TRUNK_UPWARDS: i32 = 86;
const K_TRUNK_BENDING: i32 = 87;
const K_TRUNK_CHERRY: i32 = 88;
const K_TRUNK_POPLAR: i32 = 89;
const K_FOL_BLOB: i32 = 100;
const K_FOL_FANCY: i32 = 101;
const K_FOL_DARK_OAK: i32 = 102;
const K_FOL_SPRUCE: i32 = 103;
const K_FOL_PINE: i32 = 104;
const K_FOL_MEGA_PINE: i32 = 105;
const K_FOL_JUNGLE: i32 = 106;
const K_FOL_ACACIA: i32 = 107;
const K_FOL_CHERRY: i32 = 108;
const K_FOL_BUSH: i32 = 109;
const K_FOL_RANDOM_SPREAD: i32 = 110;
const K_FOL_POPLAR: i32 = 111;
const K_DECO_BEEHIVE: i32 = 120;
const K_DECO_PLACE_ON_GROUND: i32 = 121;
const K_DECO_COCOA: i32 = 122;
const K_DECO_TRUNK_VINE: i32 = 123;
const K_DECO_LEAVE_VINE: i32 = 124;
const K_DECO_ATTACHED_TO_LEAVES: i32 = 125;
const K_DECO_ALTER_GROUND: i32 = 126;
const K_SIZE_TWO_LAYERS: i32 = 130;
const K_SIZE_THREE_LAYERS: i32 = 131;
const K_FDECO_ATTACHED_TO_LOGS: i32 = 150;
const K_FDECO_TRUNK_VINE: i32 = 151;
const K_FDECO_SHELF_MUSHROOM: i32 = 152;

unsafe fn with_feature_id(fnode: i32, p: &Pos, _placed_idx: i32) -> bool {
    // ctx.featureId stays the top-level placed feature for nested features.
    eval_feature(fnode, p)
}

pub(crate) unsafe fn place_nested(placed_idx: i32, origin: Pos) -> bool {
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
        K_F_TREE => eval_tree(node, *origin),
        K_F_LAKE => eval_lake(node, *origin),
        K_F_FALLEN => eval_fallen(node, *origin),
        K_F_HUGE_MUSHROOM => eval_huge_mushroom(node, *origin),
        K_F_MONSTER_ROOM => eval_monster_room(node, *origin),
        K_F_GEODE => eval_geode(node, *origin),
        K_F_GAP => crate::features_gap::eval_gap(nf(node, 1), nf(node, 2), origin),
        K_F_NOOP => false,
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
    // adjacency check: any of the six neighbours is air (air/cave_air/void_air)
    if is_air(state_at(x, y - 1, z)) || is_air(state_at(x, y + 1, z)) || is_air(state_at(x, y, z - 1))
        || is_air(state_at(x, y, z + 1)) || is_air(state_at(x - 1, y, z)) || is_air(state_at(x + 1, y, z))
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
// remaining 26.3 features: trees, lakes, fallen trees, huge mushrooms,
// monster rooms and geodes (ported from features263.js / trees263.js)
// ---------------------------------------------------------------------------
const TREE_MAX: usize = 2048;
const HT_CAP: usize = 8192;
static mut T_LOGS: [Pos; TREE_MAX] = [Pos { x: 0, y: 0, z: 0 }; TREE_MAX];
static mut N_LOGS: usize = 0;
static mut T_LEAVES: [Pos; TREE_MAX] = [Pos { x: 0, y: 0, z: 0 }; TREE_MAX];
static mut N_LEAVES: usize = 0;
static mut T_DECOS: [Pos; TREE_MAX] = [Pos { x: 0, y: 0, z: 0 }; TREE_MAX];
static mut N_DECOS: usize = 0;
static mut T_ROOTS: [Pos; TREE_MAX] = [Pos { x: 0, y: 0, z: 0 }; TREE_MAX];
static mut N_ROOTS: usize = 0;
static mut LOG_HT: [u64; HT_CAP] = [0; HT_CAP];
static mut LEAF_HT: [u64; HT_CAP] = [0; HT_CAP];
static mut ORDER_A: [Pos; TREE_MAX] = [Pos { x: 0, y: 0, z: 0 }; TREE_MAX];
static mut LEAF_LOGS: [Pos; TREE_MAX] = [Pos { x: 0, y: 0, z: 0 }; TREE_MAX];
static mut TC_TRUNK: i32 = -1;
static mut TC_FOLIAGE: i32 = -1;
static mut TC_SIZE: i32 = -1;
static mut TC_TRUNK_PROV: i32 = 0;
static mut TC_FOL_PROV: i32 = 0;
static mut TC_BELOW_PROV: i32 = 0;
static mut TC_DECO_OFF: i32 = 0;
static mut TC_DECO_N: i32 = 0;
static mut TC_IGNORE_VINES: bool = false;

#[inline(always)]
fn pos_key(p: &Pos) -> u64 {
    ((((p.x as u32) & 0x3ffffff) as u64) << 36)
        | ((((p.z as u32) & 0x3ffffff) as u64) << 10)
        | (((p.y + 512) & 0x3ff) as u64)
}

unsafe fn keyset_clear(ht: &mut [u64; HT_CAP]) {
    let mut i = 0;
    while i < HT_CAP {
        ht[i] = 0;
        i += 1;
    }
}

unsafe fn keyset_add(ht: &mut [u64; HT_CAP], key: u64) -> bool {
    let mut i = ((key.wrapping_mul(0x9E3779B97F4A7C15)) >> 52) as usize;
    let mut n = 0;
    while n < HT_CAP {
        if ht[i] == 0 {
            ht[i] = key + 1;
            return true;
        }
        if ht[i] == key + 1 {
            return false;
        }
        i = (i + 1) & (HT_CAP - 1);
        n += 1;
    }
    false
}

unsafe fn keyset_has(ht: &[u64; HT_CAP], key: u64) -> bool {
    let mut i = ((key.wrapping_mul(0x9E3779B97F4A7C15)) >> 52) as usize;
    let mut n = 0;
    while n < HT_CAP {
        if ht[i] == 0 {
            return false;
        }
        if ht[i] == key + 1 {
            return true;
        }
        i = (i + 1) & (HT_CAP - 1);
        n += 1;
    }
    false
}

#[inline(always)]
fn hash_bucket(p: &Pos, cap: i32) -> i32 {
    let h = (p.y.wrapping_add(p.z.wrapping_mul(31)))
        .wrapping_mul(31)
        .wrapping_add(p.x);
    (h ^ ((h as u32) >> 16) as i32) & (cap - 1)
}

// Java HashSet<BlockPos> iteration order (same as features263.javaHashSetOrder263).
unsafe fn hash_order(src: &[Pos], n: usize, out: &mut [Pos]) {
    if n < 2 {
        let mut i = 0;
        while i < n {
            out[i] = src[i];
            i += 1;
        }
        return;
    }
    let mut cap = 16i32;
    while (n as i32) > cap * 3 / 4 {
        cap *= 2;
    }
    let mut keys = [0i32; TREE_MAX];
    let mut i = 0;
    while i < n {
        out[i] = src[i];
        keys[i] = hash_bucket(&src[i], cap);
        i += 1;
    }
    // stable insertion sort by bucket index
    let mut i = 1;
    while i < n {
        let kp = keys[i];
        let pp = out[i];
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
}

unsafe fn sort_by_y_stable(list: &mut [Pos], n: usize) {
    let mut i = 1;
    while i < n {
        let v = list[i];
        let mut j = i;
        while j > 0 && list[j - 1].y > v.y {
            list[j] = list[j - 1];
            j -= 1;
        }
        list[j] = v;
        i += 1;
    }
}

#[inline(always)]
fn abs_i(v: i32) -> i32 {
    if v < 0 { -v } else { v }
}
#[inline(always)]
fn clamp_i(v: i32, lo: i32, hi: i32) -> i32 {
    if v < lo { lo } else if v > hi { hi } else { v }
}
#[inline(always)]
fn fround(v: f64) -> f64 {
    (v as f32) as f64
}

unsafe fn str_to_int(idx: i32) -> i32 {
    let b = str_bytes(idx);
    if b.is_empty() {
        return 0;
    }
    let mut neg = false;
    let mut i = 0usize;
    if b[0] == b'-' {
        neg = true;
        i = 1;
    }
    let mut v = 0i32;
    while i < b.len() {
        let c = b[i];
        if c < b'0' || c > b'9' {
            break;
        }
        v = v.wrapping_mul(10).wrapping_add((c - b'0') as i32);
        i += 1;
    }
    if neg { -v } else { v }
}

#[inline(always)]
unsafe fn valid_tree_pos(p: &Pos) -> bool {
    let s = state_at(p.x, p.y, p.z);
    is_air(s) || state_tag(s, TAG_REPLACEABLE_BY_TREES)
}
#[inline(always)]
unsafe fn is_free_pos(p: &Pos) -> bool {
    let s = state_at(p.x, p.y, p.z);
    is_air(s) || state_tag(s, TAG_REPLACEABLE_BY_TREES) || state_tag(s, TAG_LOGS)
}
#[inline(always)]
unsafe fn is_air_or_leaves(p: &Pos) -> bool {
    let s = state_at(p.x, p.y, p.z);
    is_air(s) || state_tag(s, TAG_LEAVES)
}
#[inline(always)]
unsafe fn is_vine_pos(p: &Pos) -> bool {
    state_name(state_at(p.x, p.y, p.z)) == NM_VINE
}

unsafe fn tree_write_trunk(p: Pos, st: i32) {
    let k = pos_key(&p);
    if keyset_add(&mut LOG_HT, k) {
        if N_LOGS < TREE_MAX {
            T_LOGS[N_LOGS] = p;
            N_LOGS += 1;
        }
    }
    set_state(p.x, p.y, p.z, st);
}

unsafe fn tree_write_leaf(p: Pos, st: i32) {
    let k = pos_key(&p);
    if keyset_add(&mut LEAF_HT, k) {
        if N_LEAVES < TREE_MAX {
            T_LEAVES[N_LEAVES] = p;
            N_LEAVES += 1;
        }
    }
    set_state(p.x, p.y, p.z, st);
}

unsafe fn tree_write_deco(p: Pos, st: i32) {
    if N_DECOS < TREE_MAX {
        T_DECOS[N_DECOS] = p;
        N_DECOS += 1;
    }
    set_state(p.x, p.y, p.z, st);
}

unsafe fn tree_place_leaf(p: Pos) -> bool {
    let s = state_at(p.x, p.y, p.z);
    let persistent = state_prop_value(s, NM_PERSISTENT) == NM_TRUE;
    if persistent || !valid_tree_pos(&p) {
        return false;
    }
    let mut st = eval_state_provider(TC_FOL_PROV, &mut RNG, p.x, p.y, p.z);
    if st < 0 {
        return false;
    }
    if block_has_prop(state_block(st), NM_WATERLOGGED) {
        let water = fluid_of(state_at(p.x, p.y, p.z)) == 1;
        st = state_with_prop(st, NM_WATERLOGGED, if water { NM_TRUE } else { NM_FALSE });
    }
    tree_write_leaf(p, st);
    true
}

unsafe fn tree_place_vine(p: Pos, prop: i32) {
    let st = state_with(NM_VINE, &[(prop, NM_TRUE)]);
    tree_write_deco(p, st);
}

#[inline(always)]
unsafe fn tree_floor(v: f64) -> i32 {
    v.floor() as i32
}

unsafe fn trunk_place_log(p: Pos, axis: i32) -> bool {
    if !valid_tree_pos(&p) {
        return false;
    }
    let mut st = eval_state_provider(TC_TRUNK_PROV, &mut RNG, p.x, p.y, p.z);
    if axis >= 0 {
        st = state_with_prop(st, NM_AXIS, axis);
    }
    tree_write_trunk(p, st);
    true
}

unsafe fn trunk_place_log_if_free(p: Pos, axis: i32) {
    if is_free_pos(&p) {
        trunk_place_log(p, axis);
    }
}

unsafe fn trunk_place_below(p: Pos) {
    let st = eval_state_provider(TC_BELOW_PROV, &mut RNG, p.x, p.y, p.z);
    if st >= 0 {
        tree_write_trunk(p, st);
    }
}

#[derive(Clone, Copy)]
struct Att {
    x: i32,
    y: i32,
    z: i32,
    rad: i32,
    sx: i32,
    sz: i32,
}
const ATT_MAX: usize = 512;
static mut ATT: [Att; ATT_MAX] = [Att { x: 0, y: 0, z: 0, rad: 0, sx: 1, sz: 1 }; ATT_MAX];
static mut ATT_N: usize = 0;
const HORIZ4: [[i32; 3]; 4] = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
const TREE_DIRS6: [[i32; 3]; 6] = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

unsafe fn att_push(x: i32, y: i32, z: i32, rad: i32, sx: i32, sz: i32) {
    if ATT_N < ATT_MAX {
        ATT[ATT_N] = Att { x, y, z, rad, sx, sz };
        ATT_N += 1;
    }
}

unsafe fn tree_get_height(trunk: i32) -> i32 {
    let base = nf(trunk, 1);
    let ra = nf(trunk, 2);
    let rb = nf(trunk, 3);
    base + RNG.next_int_bound(ra + 1) + RNG.next_int_bound(rb + 1)
}

unsafe fn trunk_straight(th: i32, origin: Pos) {
    trunk_place_below(Pos { x: origin.x, y: origin.y - 1, z: origin.z });
    let mut y = 0;
    while y < th {
        trunk_place_log(Pos { x: origin.x, y: origin.y + y, z: origin.z }, -1);
        y += 1;
    }
    att_push(origin.x, origin.y + th, origin.z, 0, 1, 1);
}

unsafe fn trunk_forking(th: i32, origin: Pos) {
    trunk_place_below(Pos { x: origin.x, y: origin.y - 1, z: origin.z });
    let d = HORIZ4[RNG.next_int_bound(4) as usize];
    let lean_h = th - RNG.next_int_bound(4) - 1;
    let mut lean_steps = 3 - RNG.next_int_bound(3);
    let mut tx = origin.x;
    let mut tz = origin.z;
    let mut ey = -1;
    let mut yo = 0;
    while yo < th {
        let yy = origin.y + yo;
        if yo >= lean_h && lean_steps > 0 {
            tx += d[0];
            tz += d[2];
            lean_steps -= 1;
        }
        if trunk_place_log(Pos { x: tx, y: yy, z: tz }, -1) {
            ey = yy + 1;
        }
        yo += 1;
    }
    if ey >= 0 {
        att_push(tx, ey, tz, 1, 1, 1);
    }
    tx = origin.x;
    tz = origin.z;
    let bd = HORIZ4[RNG.next_int_bound(4) as usize];
    if bd[0] != d[0] || bd[2] != d[2] {
        let bpos = lean_h - RNG.next_int_bound(2) - 1;
        let mut bsteps = 1 + RNG.next_int_bound(3);
        ey = -1;
        let mut yo = bpos;
        while yo < th && bsteps > 0 {
            if yo >= 1 {
                let yy = origin.y + yo;
                tx += bd[0];
                tz += bd[2];
                if trunk_place_log(Pos { x: tx, y: yy, z: tz }, -1) {
                    ey = yy + 1;
                }
            }
            yo += 1;
            bsteps -= 1;
        }
        if ey >= 0 {
            att_push(tx, ey, tz, 0, 1, 1);
        }
    }
}

unsafe fn trunk_giant_put(origin: Pos, x: i32, y: i32, z: i32) {
    trunk_place_log_if_free(Pos { x: origin.x + x, y: origin.y + y, z: origin.z + z }, -1);
}

unsafe fn trunk_giant_common(th: i32, origin: Pos) {
    let b = Pos { x: origin.x, y: origin.y - 1, z: origin.z };
    trunk_place_below(b);
    trunk_place_below(Pos { x: b.x + 1, y: b.y, z: b.z });
    trunk_place_below(Pos { x: b.x, y: b.y, z: b.z + 1 });
    trunk_place_below(Pos { x: b.x + 1, y: b.y, z: b.z + 1 });
    let mut hh = 0;
    while hh < th {
        trunk_giant_put(origin, 0, hh, 0);
        if hh < th - 1 {
            trunk_giant_put(origin, 1, hh, 0);
            trunk_giant_put(origin, 1, hh, 1);
            trunk_giant_put(origin, 0, hh, 1);
        }
        hh += 1;
    }
    att_push(origin.x, origin.y + th, origin.z, 0, 2, 2);
}

unsafe fn trunk_mega_jungle(th: i32, origin: Pos) {
    trunk_giant_common(th, origin);
    let mut bh = th - 2 - RNG.next_int_bound(4);
    while bh > th / 2 {
        let angle = fround(RNG.next_float() * (core::f64::consts::PI * 2.0));
        let mut bx = 0;
        let mut bz = 0;
        let mut b = 0;
        while b < 5 {
            bx = (1.5 + fround(angle.cos() * b as f64)) as i32;
            bz = (1.5 + fround(angle.sin() * b as f64)) as i32;
            let p = Pos {
                x: origin.x + bx,
                y: origin.y + bh - 3 + b / 2,
                z: origin.z + bz,
            };
            trunk_place_log(p, -1);
            b += 1;
        }
        att_push(origin.x + bx, origin.y + bh, origin.z + bz, -2, 1, 1);
        bh -= 2 + RNG.next_int_bound(4);
    }
}

unsafe fn trunk_dark_oak(th: i32, origin: Pos) {
    let b = Pos { x: origin.x, y: origin.y - 1, z: origin.z };
    trunk_place_below(b);
    trunk_place_below(Pos { x: b.x + 1, y: b.y, z: b.z });
    trunk_place_below(Pos { x: b.x, y: b.y, z: b.z + 1 });
    trunk_place_below(Pos { x: b.x + 1, y: b.y, z: b.z + 1 });
    let lean_dir = HORIZ4[RNG.next_int_bound(4) as usize];
    let lean_h = th - RNG.next_int_bound(4);
    let mut lean_steps = 2 - RNG.next_int_bound(3);
    let mut tx = origin.x;
    let mut tz = origin.z;
    let ey = origin.y + th - 1;
    let mut dy = 0;
    while dy < th {
        let yy = origin.y + dy;
        if dy >= lean_h && lean_steps > 0 {
            tx += lean_dir[0];
            tz += lean_dir[2];
            lean_steps -= 1;
        }
        let p = Pos { x: tx, y: yy, z: tz };
        if is_air_or_leaves(&p) {
            trunk_place_log(p, -1);
            trunk_place_log(Pos { x: p.x + 1, y: p.y, z: p.z }, -1);
            trunk_place_log(Pos { x: p.x, y: p.y, z: p.z + 1 }, -1);
            trunk_place_log(Pos { x: p.x + 1, y: p.y, z: p.z + 1 }, -1);
        }
        dy += 1;
    }
    att_push(tx, ey, tz, 0, 2, 2);
    let mut ox = -1;
    while ox <= 2 {
        let mut oz = -1;
        while oz <= 2 {
            let inner = ox >= 0 && ox <= 1 && oz >= 0 && oz <= 1;
            if !inner && RNG.next_int_bound(3) > 0 {
                oz += 1;
                continue;
            }
            if inner {
                oz += 1;
                continue;
            }
            let length = RNG.next_int_bound(3) + 2;
            let mut by = 0;
            while by < length {
                trunk_place_log(
                    Pos { x: origin.x + ox, y: ey - by - 1, z: origin.z + oz },-1);
                by += 1;
            }
            att_push(origin.x + ox, ey, origin.z + oz, 0, 1, 1);
            oz += 1;
        }
        ox += 1;
    }
}

#[inline(always)]
fn same_pos(a: &Pos, b: &Pos) -> bool {
    a.x == b.x && a.y == b.y && a.z == b.z
}

unsafe fn log_axis_of(start: Pos, p: Pos) -> i32 {
    let xd = abs_i(p.x - start.x);
    let zd = abs_i(p.z - start.z);
    let md = if xd > zd { xd } else { zd };
    if md > 0 {
        if xd == md { NM_X } else { NM_Z }
    } else {
        NM_Y
    }
}

unsafe fn fancy_limb(start: Pos, end: Pos, do_place: bool) -> bool {
    if !do_place && same_pos(&start, &end) {
        return true;
    }
    let dx = end.x - start.x;
    let dy = end.y - start.y;
    let dz = end.z - start.z;
    let steps = abs_i(dx).max(abs_i(dy)).max(abs_i(dz));
    if steps == 0 {
        return true;
    }
    let fx = fround(dx as f64 / steps as f64);
    let fy = fround(dy as f64 / steps as f64);
    let fz = fround(dz as f64 / steps as f64);
    let mut i = 0;
    while i <= steps {
        let bp = Pos {
            x: start.x + tree_floor(fround(0.5 + fround(i as f64 * fx))),
            y: start.y + tree_floor(fround(0.5 + fround(i as f64 * fy))),
            z: start.z + tree_floor(fround(0.5 + fround(i as f64 * fz))),
        };
        if do_place {
            let ax = log_axis_of(start, bp);
            trunk_place_log(bp, ax);
        } else if !is_free_pos(&bp) {
            return false;
        }
        i += 1;
    }
    true
}

unsafe fn fancy_tree_shape(height: i32, y: i32) -> f64 {
    if (y as f64) < fround(height as f64 * 0.3) {
        return -1.0;
    }
    let radius = fround(height as f64 / 2.0);
    let adjacent = fround(radius - y as f64);
    let mut distance = fround(fround(radius * radius - adjacent * adjacent).sqrt());
    if adjacent == 0.0 {
        distance = radius;
    } else if adjacent.abs() >= radius {
        return 0.0;
    }
    fround(distance * 0.5)
}

unsafe fn fancy_trim(height: i32, local_y: i32) -> bool {
    (local_y as f64) >= height as f64 * 0.2
}

unsafe fn trunk_fancy(th: i32, origin: Pos) {
    let height = th + 2;
    let trunk_height = (height as f64 * 0.618).floor() as i32;
    trunk_place_below(Pos { x: origin.x, y: origin.y - 1, z: origin.z });
    let trunk_top = origin.y + trunk_height;
    let mut cpos = [Pos { x: 0, y: 0, z: 0 }; 128];
    let mut cbase = [0i32; 128];
    let mut nc = 1usize;
    cpos[0] = Pos { x: origin.x, y: origin.y + height - 5, z: origin.z };
    cbase[0] = trunk_top;
    let mut rel_y = height - 5;
    while rel_y >= 0 {
        let shape = fancy_tree_shape(height, rel_y);
        if shape < 0.0 {
            rel_y -= 1;
            continue;
        }
        let radius = shape * (RNG.next_float() + 0.328);
        let angle = fround(RNG.next_float() * 2.0) * core::f64::consts::PI;
        let x = radius * angle.sin() + 0.5;
        let z = radius * angle.cos() + 0.5;
        let check_start = Pos {
            x: origin.x + tree_floor(x),
            y: origin.y + rel_y - 1,
            z: origin.z + tree_floor(z),
        };
        let check_end = Pos { x: check_start.x, y: check_start.y + 5, z: check_start.z };
        if fancy_limb(check_start, check_end, false) {
            let ddx = (origin.x - check_start.x) as f64;
            let ddz = (origin.z - check_start.z) as f64;
            let bh = check_start.y as f64 - (ddx * ddx + ddz * ddz).sqrt() * 0.381;
            let top_y = if bh > trunk_top as f64 { trunk_top } else { bh.floor() as i32 };
            let base = Pos { x: origin.x, y: top_y, z: origin.z };
            if fancy_limb(base, check_start, false) {
                if nc < cpos.len() {
                    cpos[nc] = check_start;
                    cbase[nc] = top_y;
                    nc += 1;
                }
            }
        }
        rel_y -= 1;
    }
    fancy_limb(origin, Pos { x: origin.x, y: origin.y + trunk_height, z: origin.z }, true);
    let mut i = 0usize;
    while i < nc {
        let base = Pos { x: origin.x, y: cbase[i], z: origin.z };
        if !same_pos(&base, &cpos[i]) && fancy_trim(height, cbase[i] - origin.y) {
            fancy_limb(base, cpos[i], true);
        }
        i += 1;
    }
    let mut i = 0usize;
    while i < nc {
        if fancy_trim(height, cbase[i] - origin.y) {
            att_push(cpos[i].x, cpos[i].y, cpos[i].z, 0, 1, 1);
        }
        i += 1;
    }
}

unsafe fn grow_through_tag(p: Pos, tag: i32) -> bool {
    if tag < 0 {
        return false;
    }
    state_tag(state_at(p.x, p.y, p.z), tag)
}

unsafe fn trunk_place_log_up(p: Pos, tag: i32) -> bool {
    if !(valid_tree_pos(&p) || grow_through_tag(p, tag)) {
        return false;
    }
    let st = eval_state_provider(TC_TRUNK_PROV, &mut RNG, p.x, p.y, p.z);
    tree_write_trunk(p, st);
    true
}

unsafe fn trunk_upwards(trunk: i32, th: i32, origin: Pos) {
    let tag = nf(trunk, 7);
    let prob = dbl(nf(trunk, 6));
    let mut height_pos = 0;
    while height_pos < th {
        let current = origin.y + height_pos;
        let placed = trunk_place_log_up(Pos { x: origin.x, y: current, z: origin.z }, tag);
        if placed && height_pos < th - 1 && RNG.next_float() < prob {
            let bd = HORIZ4[RNG.next_int_bound(4) as usize];
            let blen = eval_int(nf(trunk, 4), &mut RNG);
            let bpos = (blen - eval_int(nf(trunk, 4), &mut RNG) - 1).max(0);
            let bsteps = eval_int(nf(trunk, 5), &mut RNG);
            let mut along = current + bpos;
            let mut lx = origin.x;
            let mut lz = origin.z;
            let mut steps = bsteps;
            let mut idx = bpos;
            while idx < th && steps > 0 {
                if idx >= 1 {
                    let ph = current + idx;
                    along = ph;
                    lx += bd[0];
                    lz += bd[2];
                    if trunk_place_log_up(Pos { x: lx, y: ph, z: lz }, tag) {
                        along += 1;
                    }
                    att_push(lx, ph, lz, 0, 1, 1);
                }
                idx += 1;
                steps -= 1;
            }
            if along - current > 1 {
                att_push(lx, along, lz, 0, 1, 1);
                att_push(lx, along - 2, lz, 0, 1, 1);
            }
        }
        if height_pos == th - 1 {
            att_push(origin.x, current + 1, origin.z, 0, 1, 1);
        }
        height_pos += 1;
    }
}

unsafe fn trunk_bending(trunk: i32, th: i32, origin: Pos) {
    let min_leaves = nf(trunk, 4);
    let dir = HORIZ4[RNG.next_int_bound(4) as usize];
    let log_h = th - 1;
    let mut p = origin;
    trunk_place_below(Pos { x: p.x, y: p.y - 1, z: p.z });
    let mut i = 0;
    while i <= log_h {
        if i + 1 >= log_h + RNG.next_int_bound(2) {
            p.x += dir[0];
            p.z += dir[2];
        }
        if valid_tree_pos(&p) {
            trunk_place_log(p, -1);
        }
        if i >= min_leaves {
            att_push(p.x, p.y, p.z, 0, 1, 1);
        }
        p.y += 1;
        i += 1;
    }
    let dlen = eval_int(nf(trunk, 5), &mut RNG);
    let mut i = 0;
    while i <= dlen {
        if valid_tree_pos(&p) {
            trunk_place_log(p, -1);
        }
        att_push(p.x, p.y, p.z, 0, 1, 1);
        p.x += dir[0];
        p.z += dir[2];
        i += 1;
    }
}

unsafe fn cherry_generate_branch(
    trunk: i32, th: i32, origin: Pos, axis: i32, bdir: [i32; 3], offset_from_origin: i32,
    middle_up: bool,
) {
    let mut lp = Pos { x: origin.x, y: origin.y + offset_from_origin, z: origin.z };
    let branch_end_y = th - 1 + eval_int(nf(trunk, 7), &mut RNG);
    let extend_away = middle_up || branch_end_y < offset_from_origin;
    let dist_trunk = eval_int(nf(trunk, 5), &mut RNG) + if extend_away { 1 } else { 0 };
    let branch_end = Pos {
        x: origin.x + bdir[0] * dist_trunk,
        y: origin.y + branch_end_y,
        z: origin.z + bdir[2] * dist_trunk,
    };
    let horiz_steps = if extend_away { 2 } else { 1 };
    let mut i = 0;
    while i < horiz_steps {
        lp.x += bdir[0];
        lp.z += bdir[2];
        trunk_place_log(lp, axis);
        i += 1;
    }
    let vert_y = if branch_end.y > lp.y { 1 } else { -1 };
    loop {
        let dist = abs_i(lp.x - branch_end.x) + abs_i(lp.y - branch_end.y)
            + abs_i(lp.z - branch_end.z);
        if dist == 0 {
            break;
        }
        let chance = fround(abs_i(branch_end.y - lp.y) as f64 / dist as f64);
        let grow_vert = RNG.next_float() < chance;
        if grow_vert {
            lp.y += vert_y;
            trunk_place_log(lp, -1);
        } else {
            lp.x += bdir[0];
            lp.z += bdir[2];
            trunk_place_log(lp, axis);
        }
    }
    att_push(branch_end.x, branch_end.y + 1, branch_end.z, 0, 1, 1);
}

unsafe fn trunk_cherry(trunk: i32, th: i32, origin: Pos) {
    trunk_place_below(Pos { x: origin.x, y: origin.y - 1, z: origin.z });
    let first = (th - 1 + eval_int(nf(trunk, 6), &mut RNG)).max(0);
    let mut second = (th - 1 + eval_int(nf(trunk, 8), &mut RNG)).max(0);
    if second >= first {
        second += 1;
    }
    let count = eval_int(nf(trunk, 4), &mut RNG);
    let has_middle = count == 3;
    let has_both = count >= 2;
    let trunk_h = if has_middle {
        th
    } else if has_both {
        first.max(second) + 1
    } else {
        first + 1
    };
    let mut y = 0;
    while y < trunk_h {
        trunk_place_log(Pos { x: origin.x, y: origin.y + y, z: origin.z }, -1);
        y += 1;
    }
    if has_middle {
        att_push(origin.x, origin.y + trunk_h, origin.z, 0, 1, 1);
    }
    let td = HORIZ4[RNG.next_int_bound(4) as usize];
    let axis = if td[0] != 0 { NM_X } else { NM_Z };
    cherry_generate_branch(trunk, th, origin, axis, td, first, first < trunk_h - 1);
    if has_both {
        cherry_generate_branch(
            trunk, th, origin, axis, [-td[0], 0, -td[2]], second, second < trunk_h - 1,
        );
    }
}

unsafe fn shuffle_dirs6(arr: &mut [[i32; 3]; 6]) {
    let mut i = 6usize;
    while i > 1 {
        let j = RNG.next_int_bound(i as i32) as usize;
        let t = arr[i - 1];
        arr[i - 1] = arr[j];
        arr[j] = t;
        i -= 1;
    }
}

unsafe fn trunk_poplar(trunk: i32, th: i32, origin: Pos) {
    trunk_place_below(Pos { x: origin.x, y: origin.y - 1, z: origin.z });
    let above_branches = th - eval_int(nf(trunk, 4), &mut RNG);
    let mut y = 0;
    while y < th {
        trunk_place_log(Pos { x: origin.x, y: origin.y + y, z: origin.z }, -1);
        let mut all = TREE_DIRS6;
        shuffle_dirs6(&mut all);
        let mut hd = [[0i32; 3]; 4];
        let mut hn = 0usize;
        let mut k = 0;
        while k < 6 {
            if all[k][1] == 0 {
                hd[hn] = all[k];
                hn += 1;
            }
            k += 1;
        }
        if above_branches - 1 == y {
            let branches = eval_int(nf(trunk, 5), &mut RNG);
            let mut x = 0;
            while x < branches {
                let bd = if (x as usize) < hn { hd[x as usize] } else { hd[hn - 1] };
                let ax = if bd[0] != 0 { NM_X } else { NM_Z };
                trunk_place_log(
                    Pos { x: origin.x + bd[0], y: origin.y + y, z: origin.z + bd[2] }, ax);
                x += 1;
            }
        }
        y += 1;
    }
    att_push(origin.x, origin.y + above_branches, origin.z, 0, 1, 1);
}

unsafe fn tree_place_trunk(trunk: i32, th: i32, origin: Pos) {
    match node_kind(trunk) {
        K_TRUNK_STRAIGHT => trunk_straight(th, origin),
        K_TRUNK_FORKING => trunk_forking(th, origin),
        K_TRUNK_GIANT => trunk_giant_common(th, origin),
        K_TRUNK_MEGA_JUNGLE => trunk_mega_jungle(th, origin),
        K_TRUNK_DARK_OAK => trunk_dark_oak(th, origin),
        K_TRUNK_FANCY => trunk_fancy(th, origin),
        K_TRUNK_UPWARDS => trunk_upwards(trunk, th, origin),
        K_TRUNK_BENDING => trunk_bending(trunk, th, origin),
        K_TRUNK_CHERRY => trunk_cherry(trunk, th, origin),
        K_TRUNK_POPLAR => trunk_poplar(trunk, th, origin),
        _ => {}
    }
}

macro_rules! tree_row {
    ($radius:expr, $dt:ident, $dx:ident, $dz:ident, $r:ident, $sdx:ident, $sdz:ident, $body:block) => {{
        let __rad = $radius;
        let __off = if $dt { 1 } else { 0 };
        let mut $dx = -__rad;
        while $dx <= __rad + __off {
            let mut $dz = -__rad;
            while $dz <= __rad + __off {
                {
                    let $r = __rad;
                    let $sdx = if $dt { abs_i($dx).min(abs_i($dx - 1)) } else { abs_i($dx) };
                    let $sdz = if $dt { abs_i($dz).min(abs_i($dz - 1)) } else { abs_i($dz) };
                    $body
                }
                $dz += 1;
            }
            $dx += 1;
        }
    }};
}

unsafe fn dark_oak_row(px: i32, py: i32, pz: i32, rad: i32, y: i32, dt: bool) {
    tree_row!(rad, dt, dx, dz, r, sdx, sdz, {
        let mut skip = false;
        if !(y != 0 || !dt || (dx != -r && dx < r) || (dz != -r && dz < r)) {
            skip = true;
        } else if y == -1 && !dt {
            skip = sdx == r && sdz == r;
        } else if y == 1 {
            skip = sdx + sdz > r * 2 - 2;
        }
        if !skip {
            tree_place_leaf(Pos { x: px + dx, y: py + y, z: pz + dz });
        }
    });
}

unsafe fn foliage_radius(fol: i32, trunk_h: i32) -> i32 {
    let base = eval_int(nf(fol, 1), &mut RNG);
    if node_kind(fol) == K_FOL_PINE {
        let b = trunk_h + 1;
        return base + RNG.next_int_bound(if b < 1 { 1 } else { b });
    }
    base
}

unsafe fn foliage_height(fol: i32, tree_h: i32) -> i32 {
    match node_kind(fol) {
        K_FOL_BLOB | K_FOL_FANCY | K_FOL_JUNGLE | K_FOL_BUSH => nf(fol, 3),
        K_FOL_DARK_OAK => 4,
        K_FOL_SPRUCE => {
            let v = tree_h - eval_int(nf(fol, 3), &mut RNG);
            if v < 4 { 4 } else { v }
        }
        K_FOL_PINE | K_FOL_MEGA_PINE | K_FOL_CHERRY | K_FOL_RANDOM_SPREAD
        | K_FOL_POPLAR => eval_int(nf(fol, 3), &mut RNG),
        K_FOL_ACACIA => 0,
        _ => 0,
    }
}

unsafe fn foliage_create(
    fol: i32, tree_h: i32, att: Att, fh: i32, leaf_r: i32, offset_val: i32,
) {
    let dt = att.sx == 2 && att.sz == 2;
    match node_kind(fol) {
        K_FOL_BLOB => {
            let fh2 = fh;
            let mut yo = offset_val;
            while yo >= offset_val - fh2 {
                let rad = (leaf_r + att.rad - 1 - yo / 2).max(0);
                tree_row!(rad, dt, dx, dz, r, sdx, sdz, {
                    let mut skip = false;
                    if sdx == r && sdz == r {
                        let z = RNG.next_int_bound(2) == 0;
                        skip = z || yo == 0;
                    }
                    if !skip {
                        tree_place_leaf(Pos { x: att.x + dx, y: att.y + yo, z: att.z + dz });
                    }
                });
                yo -= 1;
            }
        }
        K_FOL_FANCY => {
            let mut yo = offset_val;
            while yo >= offset_val - fh {
                let rad = leaf_r
                    + if yo == offset_val || yo == offset_val - fh { 0 } else { 1 };
                tree_row!(rad, dt, dx, dz, r, sdx, sdz, {
                    let ax = fround(fround(sdx as f64 + 0.5) * fround(sdx as f64 + 0.5));
                    let az = fround(fround(sdz as f64 + 0.5) * fround(sdz as f64 + 0.5));
                    let rr = fround(r as f64 * r as f64);
                    if !(ax + az > rr) {
                        tree_place_leaf(Pos { x: att.x + dx, y: att.y + yo, z: att.z + dz });
                    }
                });
                yo -= 1;
            }
        }
        K_FOL_DARK_OAK => {
            let px = att.x;
            let py = att.y + offset_val;
            let pz = att.z;
            if dt {
                dark_oak_row(px, py, pz, leaf_r + 2, -1, dt);
                dark_oak_row(px, py, pz, leaf_r + 3, 0, dt);
                dark_oak_row(px, py, pz, leaf_r + 2, 1, dt);
                if RNG.next_bool() {
                    dark_oak_row(px, py, pz, leaf_r, 2, dt);
                }
            } else {
                dark_oak_row(px, py, pz, leaf_r + 2, -1, dt);
                dark_oak_row(px, py, pz, leaf_r + 1, 0, dt);
            }
        }
        K_FOL_SPRUCE => {
            let mut cur = RNG.next_int_bound(2);
            let mut max_r = 1;
            let mut min_r = 0;
            let fh2 = fh;
            let mut yo = offset_val;
            while yo >= -fh2 {
                tree_row!(cur, dt, dx, dz, r, sdx, sdz, {
                    if !(sdx == r && sdz == r && r > 0) {
                        tree_place_leaf(Pos { x: att.x + dx, y: att.y + yo, z: att.z + dz });
                    }
                });
                if cur >= max_r {
                    cur = min_r;
                    min_r = 1;
                    max_r = (max_r + 1).min(leaf_r + att.rad);
                } else {
                    cur += 1;
                }
                yo -= 1;
            }
        }
        K_FOL_PINE => {
            let mut cur = 0;
            let fh2 = fh;
            let mut yo = offset_val;
            while yo >= offset_val - fh2 {
                tree_row!(cur, dt, dx, dz, r, sdx, sdz, {
                    if !(sdx == r && sdz == r && r > 0) {
                        tree_place_leaf(Pos { x: att.x + dx, y: att.y + yo, z: att.z + dz });
                    }
                });
                if cur >= 1 && yo == offset_val - fh2 + 1 {
                    cur -= 1;
                } else if cur < leaf_r + att.rad {
                    cur += 1;
                }
                yo -= 1;
            }
        }
        K_FOL_MEGA_PINE => {
            let mut prev = 0;
            let fh2 = fh;
            let mut yy = att.y - fh2 + offset_val;
            while yy <= att.y + offset_val {
                let yo = att.y - yy;
                let smooth = leaf_r + att.rad
                    + tree_floor(fround((fround(yo as f64) / fround(fh2 as f64)) * 3.5));
                let jagged = if yo > 0 && smooth == prev && (yy & 1) == 0 {
                    smooth + 1
                } else {
                    smooth
                };
                tree_row!(jagged, dt, dx, dz, r, sdx, sdz, {
                    let mut skip = false;
                    if sdx + sdz >= 7 {
                        skip = true;
                    } else if sdx * sdx + sdz * sdz > r * r {
                        skip = true;
                    }
                    if !skip {
                        tree_place_leaf(Pos { x: att.x + dx, y: yy, z: att.z + dz });
                    }
                });
                prev = smooth;
                yy += 1;
            }
        }
        K_FOL_JUNGLE => {
            let leaf_h = (if dt { fh } else { 1 + RNG.next_int_bound(2) });
            let mut yo = offset_val;
            while yo >= offset_val - leaf_h {
                let rad = leaf_r + att.rad + 1 - yo;
                tree_row!(rad, dt, dx, dz, r, sdx, sdz, {
                    if !(sdx + sdz >= 7 || sdx * sdx + sdz * sdz > r * r) {
                        tree_place_leaf(Pos { x: att.x + dx, y: att.y + yo, z: att.z + dz });
                    }
                });
                yo -= 1;
            }
        }
        K_FOL_ACACIA => {
            let px = att.x;
            let py = att.y + offset_val;
            let pz = att.z;
            let r1 = leaf_r + att.rad;
            tree_row!(r1, dt, dx, dz, r, sdx, sdz, {
                if !(sdx == r && sdz == r && r > 0) {
                    tree_place_leaf(Pos { x: px + dx, y: py - 1 - fh, z: pz + dz });
                }
            });
            let r2 = leaf_r - 1;
            tree_row!(r2, dt, dx, dz, r, sdx, sdz, {
                if !(sdx == r && sdz == r && r > 0) {
                    tree_place_leaf(Pos { x: px + dx, y: py - fh, z: pz + dz });
                }
            });
            let r3 = leaf_r + att.rad - 1;
            tree_row!(r3, dt, dx, dz, r, sdx, sdz, {
                let skip = if 0 == 0 {
                    (sdx > 1 || sdz > 1) && sdx != 0 && sdz != 0
                } else {
                    sdx == r && sdz == r && r > 0
                };
                if !skip {
                    tree_place_leaf(Pos { x: px + dx, y: py, z: pz + dz });
                }
            });
        }
        _ => {}
    }
}

#[inline(always)]
fn leaves_contains(p: Pos) -> bool {
    // leafKeys only holds placed leaves; checked under the caller's unsafe.
    unsafe { keyset_has(&LEAF_HT, pos_key(&p)) }
}

unsafe fn cherry_skip(fol: i32, sdx: i32, y: i32, sdz: i32, r: i32) -> bool {
    if y == -1 && (sdx == r || sdz == r) {
        if RNG.next_float() < dbl(nf(fol, 4)) {
            return true;
        }
    }
    let corner = sdx == r && sdz == r;
    let wide = r > 2;
    if wide {
        if corner {
            return true;
        }
        if sdx + sdz > r * 2 - 2 && RNG.next_float() < dbl(nf(fol, 5)) {
            return true;
        }
        return false;
    }
    corner && RNG.next_float() < dbl(nf(fol, 5))
}

unsafe fn cherry_try_ext(rng_chance: f64, log_pos: Pos, p: Pos) -> bool {
    let dist = abs_i(p.x - log_pos.x) + abs_i(p.y - log_pos.y) + abs_i(p.z - log_pos.z);
    if dist >= 7 {
        return false;
    }
    if RNG.next_float() > rng_chance {
        return false;
    }
    tree_place_leaf(p)
}

unsafe fn cherry_hanging_row(
    fol: i32, origin: Pos, radius: i32, y: i32, dt: bool, hang: f64, hang_ext: f64,
) {
    // first, the signed row itself
    tree_row!(radius, dt, dx, dz, r, sdx, sdz, {
        if !cherry_skip(fol, sdx, y, sdz, r) {
            tree_place_leaf(Pos { x: origin.x + dx, y: origin.y + y, z: origin.z + dz });
        }
    });
    let off = if dt { 1 } else { 0 };
    let log_pos = Pos { x: origin.x, y: origin.y - 1, z: origin.z };
    let mut e = 0;
    while e < 4 {
        let along = HORIZ4[e];
        let to_edge = [-along[2], 0, along[0]];
        let ote = if to_edge[0] > 0 || to_edge[2] > 0 { radius + off } else { radius };
        let mut px = origin.x + to_edge[0] * ote + (-along[0]) * radius;
        let mut py = origin.y + y - 1;
        let mut pz = origin.z + to_edge[2] * ote + (-along[2]) * radius;
        let mut i = -radius;
        while i < radius + off {
            let up = Pos { x: px, y: py + 1, z: pz };
            if leaves_contains(up) {
                let cur = Pos { x: px, y: py, z: pz };
                if cherry_try_ext(hang, log_pos, cur) {
                    cherry_try_ext(hang_ext, log_pos, Pos { x: px, y: py - 1, z: pz });
                }
            }
            px += along[0];
            py += along[1];
            pz += along[2];
            i += 1;
        }
        e += 1;
    }
}

unsafe fn foliage_create2(
    fol: i32, tree_h: i32, att: Att, fh: i32, leaf_r: i32, offset_val: i32,
) {
    let dt = att.sx == 2 && att.sz == 2;
    match node_kind(fol) {
        K_FOL_CHERRY => {
            let px = att.x;
            let py = att.y + offset_val;
            let pz = att.z;
            let cur = leaf_r + att.rad - 1;
            let mut y = fh - 5;
            let r0 = cur - 2;
            tree_row!(r0, dt, dx, dz, r, sdx, sdz, {
                if !cherry_skip(fol, sdx, fh - 3, sdz, r) {
                    tree_place_leaf(Pos { x: px + dx, y: py + fh - 3, z: pz + dz });
                }
            });
            let r1 = cur - 1;
            tree_row!(r1, dt, dx, dz, r, sdx, sdz, {
                if !cherry_skip(fol, sdx, fh - 4, sdz, r) {
                    tree_place_leaf(Pos { x: px + dx, y: py + fh - 4, z: pz + dz });
                }
            });
            while y >= 0 {
                tree_row!(cur, dt, dx, dz, r, sdx, sdz, {
                    if !cherry_skip(fol, sdx, y, sdz, r) {
                        tree_place_leaf(Pos { x: px + dx, y: py + y, z: pz + dz });
                    }
                });
                y -= 1;
            }
            let hang = dbl(nf(fol, 6));
            let hang_ext = dbl(nf(fol, 7));
            let pos = Pos { x: px, y: py, z: pz };
            cherry_hanging_row(fol, pos, cur, -1, dt, hang, hang_ext);
            cherry_hanging_row(fol, pos, cur - 1, -2, dt, hang, hang_ext);
        }
        K_FOL_BUSH => {
            let fh2 = fh;
            let mut yo = offset_val;
            while yo >= offset_val - fh2 {
                let rad = leaf_r + att.rad - 1 - yo;
                tree_row!(rad, dt, dx, dz, r, sdx, sdz, {
                    let mut skip = false;
                    if sdx == r && sdz == r {
                        skip = RNG.next_int_bound(2) == 0;
                    }
                    if !skip {
                        tree_place_leaf(Pos { x: att.x + dx, y: att.y + yo, z: att.z + dz });
                    }
                });
                yo -= 1;
            }
        }
        K_FOL_RANDOM_SPREAD => {
            let attempts = nf(fol, 4);
            let mut i = 0;
            while i < attempts {
                let ox = RNG.next_int_bound(leaf_r) - RNG.next_int_bound(leaf_r);
                let oy = RNG.next_int_bound(fh) - RNG.next_int_bound(fh);
                let oz = RNG.next_int_bound(leaf_r) - RNG.next_int_bound(leaf_r);
                tree_place_leaf(Pos { x: att.x + ox, y: att.y + oy, z: att.z + oz });
                i += 1;
            }
        }
        _ => {}
    }
}

#[inline(always)]
fn is_left_lower_or_right_top(dx: i32, dz: i32) -> bool {
    (dx > 0 && dz < 0) || (dz > 0 && dx < 0)
}
#[inline(always)]
fn is_left_top_or_right_lower(dx: i32, dz: i32) -> bool {
    (dx > 0 && dz > 0) || (dz < 0 && dx < 0)
}

unsafe fn poplar_row(
    origin: Pos, cur: i32, y: i32, dt: bool, fh: i32, flip: bool, side_hole: f64,
) {
    tree_row!(cur, dt, dx, dz, r, sdx, sdz, {
        let should_partial = fh - 1 == y || fh - 2 == y;
        let small = if flip { is_left_top_or_right_lower(dx, dz) } else { is_left_lower_or_right_top(dx, dz) };
        let corner = if small { cur - 1 } else if should_partial { cur + 1 } else { cur };
        let adx = abs_i(dx);
        let adz = abs_i(dz);
        let on_edge = adx == cur || adz == cur;
        if !(should_partial && on_edge) {
            let extra = if RNG.next_float() <= side_hole { 1 } else { 0 };
            if adx + adz <= cur * 2 - (corner + extra) {
                tree_place_leaf(Pos { x: origin.x + dx, y: origin.y + y, z: origin.z + dz });
            }
        }
    });
}

unsafe fn foliage_poplar(fol: i32, att: Att, fh: i32, leaf_r: i32, offset_val: i32) {
    let dt = att.sx == 2 && att.sz == 2;
    let px = att.x;
    let py = att.y + offset_val;
    let pz = att.z;
    let cur = leaf_r + att.rad - 1;
    let flip = RNG.next_bool();
    let side = dbl(nf(fol, 4));
    poplar_row(Pos { x: px, y: py, z: pz }, cur - 2, fh - 1, dt, fh, flip, side);
    poplar_row(Pos { x: px, y: py, z: pz }, cur - 1, fh - 2, dt, fh, flip, side);
    poplar_row(Pos { x: px, y: py, z: pz }, cur - 1, fh - 3, dt, fh, flip, side);
    let mut y = fh - 4;
    while y >= 1 {
        poplar_row(Pos { x: px, y: py, z: pz }, cur, y, dt, fh, flip, side);
        y -= 1;
    }
    let off = if dt { 1 } else { 0 };
    let mut dx = -cur;
    while dx <= cur + off {
        let mut dz = -cur;
        while dz <= cur + off {
            let adx = abs_i(dx);
            let adz = abs_i(dz);
            let small = if flip { is_left_top_or_right_lower(dx, dz) } else { is_left_lower_or_right_top(dx, dz) };
            let corner = if small { cur - 1 } else { cur };
            let inside = adx + adz <= cur * 2 - (corner + 2);
            let mid = (adz != 0 || cur - adx < 4) && (adx != 0 || cur - adz < 4);
            if inside && !mid {
                let p = Pos { x: px + dx, y: py + fh - 4, z: pz + dz };
                let leaf_state = eval_state_provider(TC_FOL_PROV, &mut RNG, p.x, p.y, p.z);
                if state_at(p.x, p.y, p.z) == leaf_state {
                    let log_state = eval_state_provider(TC_TRUNK_PROV, &mut RNG, p.x, p.y, p.z);
                    let ax = if adz == 0 { NM_X } else { NM_Z };
                    tree_write_leaf(p, state_with_prop(log_state, NM_AXIS, ax));
                }
            }
            dz += 1;
        }
        dx += 1;
    }
    let r1 = cur - 1;
    poplar_row(Pos { x: px, y: py, z: pz }, r1, 0, dt, fh, flip, side);
    let r2 = clamp_i(cur - 2, 1, 2);
    poplar_row(Pos { x: px, y: py, z: pz }, r2, -1, dt, fh, flip, side);
}

const SHAPE_MAX: usize = 65536;
const BUCKET_MAX: usize = 1024;
static mut T_SHAPE: [u8; SHAPE_MAX] = [0; SHAPE_MAX];
static mut B_POS: [[Pos; BUCKET_MAX]; 7] = [[Pos { x: 0, y: 0, z: 0 }; BUCKET_MAX]; 7];
static mut B_N: [usize; 7] = [0; 7];
static mut B_CAP: [i32; 7] = [16; 7];
static mut BLACK_KEYS: [u64; 4096] = [0; 4096];

#[inline(always)]
fn leaves_contains_key(p: Pos) -> bool {
    unsafe { keyset_has(&LEAF_HT, pos_key(&p)) }
}

unsafe fn bucket_add(bi: usize, p: Pos) {
    let k = pos_key(&p);
    let mut i = 0;
    while i < B_N[bi] {
        let q = &B_POS[bi][i];
        if pos_key(q) == k {
            return;
        }
        i += 1;
    }
    if B_N[bi] >= BUCKET_MAX {
        return;
    }
    B_POS[bi][B_N[bi]] = p;
    B_N[bi] += 1;
    if (B_N[bi] as i32) > (B_CAP[bi] * 3) / 4 {
        B_CAP[bi] *= 2;
    }
}

unsafe fn optional_distance(p: Pos) -> i32 {
    let s = state_at(p.x, p.y, p.z);
    if state_tag(s, TAG_PREVENTS_LEAF_DECAY) {
        return 0;
    }
    let bid = state_block(s);
    if !block_has_prop(bid, NM_DISTANCE) {
        return -1;
    }
    str_to_int(state_prop_value(s, NM_DISTANCE))
}

unsafe fn update_leaves(bb_min: Pos, bb_max: Pos, leaf_logs_n: usize) {
    let sx = bb_max.x - bb_min.x + 1;
    let sy = bb_max.y - bb_min.y + 1;
    let sz = bb_max.z - bb_min.z + 1;
    if sx <= 0 || sy <= 0 || sz <= 0 {
        return;
    }
    let vol = sx as usize * sy as usize * sz as usize;
    if vol > SHAPE_MAX {
        return;
    }
    let mut i = 0usize;
    while i < vol {
        T_SHAPE[i] = 0;
        i += 1;
    }
    let idx_of = |x: i32, y: i32, z: i32| -> usize {
        ((x - bb_min.x) + (z - bb_min.z) * sx + (y - bb_min.y) * sx * sz) as usize
    };
    let inside = |x: i32, y: i32, z: i32| -> bool {
        x >= bb_min.x && x <= bb_max.x && y >= bb_min.y && y <= bb_max.y
            && z >= bb_min.z && z <= bb_max.z
    };
    let mut k = 0usize;
    while k < N_DECOS {
        let p = T_DECOS[k];
        if inside(p.x, p.y, p.z) {
            T_SHAPE[idx_of(p.x, p.y, p.z)] = 1;
        }
        k += 1;
    }
    let mut bi = 0usize;
    while bi < 7 {
        B_N[bi] = 0;
        B_CAP[bi] = 16;
        bi += 1;
    }
    let mut i = 0usize;
    while i < leaf_logs_n {
        bucket_add(0, LEAF_LOGS[i]);
        i += 1;
    }
    let mut smallest = 0usize;
    loop {
        while smallest < 7 && B_N[smallest] == 0 {
            smallest += 1;
        }
        if smallest >= 7 {
            break;
        }
        // HashSet bucket iteration order: first entry with the smallest bucket.
        let cap = B_CAP[smallest];
        let mut best_i = usize::MAX;
        let mut best_k = i32::MAX;
        let mut j = 0usize;
        while j < B_N[smallest] {
            let key = hash_bucket(&B_POS[smallest][j], cap);
            if key < best_k {
                best_k = key;
                best_i = j;
            }
            j += 1;
        }
        if best_i == usize::MAX {
            continue;
        }
        let p = B_POS[smallest][best_i];
        let mut m = best_i;
        while m + 1 < B_N[smallest] {
            B_POS[smallest][m] = B_POS[smallest][m + 1];
            m += 1;
        }
        B_N[smallest] -= 1;
        if !inside(p.x, p.y, p.z) {
            continue;
        }
        if smallest != 0 {
            let st = state_at(p.x, p.y, p.z);
            if block_has_prop(state_block(st), NM_DISTANCE) {
                set_state(p.x, p.y, p.z, with_int_property(st, NM_DISTANCE, smallest as i32));
            }
        }
        T_SHAPE[idx_of(p.x, p.y, p.z)] = 1;
        let mut d = 0usize;
        while d < 6 {
            let v = TREE_DIRS6[d];
            let nx = p.x + v[0];
            let ny = p.y + v[1];
            let nz = p.z + v[2];
            if inside(nx, ny, nz) && T_SHAPE[idx_of(nx, ny, nz)] == 0 {
                let dist = optional_distance(Pos { x: nx, y: ny, z: nz });
                if dist >= 0 {
                    let nd = dist.min(smallest as i32 + 1);
                    if nd < 7 {
                        bucket_add(nd as usize, Pos { x: nx, y: ny, z: nz });
                        if (nd as usize) < smallest {
                            smallest = nd as usize;
                        }
                    }
                }
            }
            d += 1;
        }
    }
}

unsafe fn default_block_state(name_idx: i32) -> i32 {
    let bid = block_by_name(name_idx);
    if bid < 0 {
        0
    } else {
        block_field(bid, 3)
    }
}

unsafe fn horiz_dir_name(i: usize) -> i32 {
    match i {
        0 => NM_NORTH,
        1 => NM_EAST,
        2 => NM_SOUTH,
        _ => NM_WEST,
    }
}

#[inline(always)]
unsafe fn is_vine_pos2(p: Pos) -> bool {
    state_name(state_at(p.x, p.y, p.z)) == NM_VINE
}

#[inline(always)]
unsafe fn free_tree_pos(p: Pos) -> bool {
    let s = state_at(p.x, p.y, p.z);
    is_air(s) || state_tag(s, TAG_REPLACEABLE_BY_TREES) || state_tag(s, TAG_LOGS)
}

unsafe fn deco_beehive(node: i32) {
    if N_LOGS == 0 {
        return;
    }
    let prob = dbl(nf(node, 1));
    if RNG.next_float() >= prob {
        return;
    }
    let hive_y = if N_LEAVES > 0 {
        let a = T_LEAVES[0].y - 1;
        let b = T_LOGS[0].y + 1;
        if a > b { a } else { b }
    } else {
        let a = T_LOGS[0].y + 1 + RNG.next_int_bound(3);
        let b = T_LOGS[N_LOGS - 1].y;
        if a < b { a } else { b }
    };
    let mut hp = [Pos { x: 0, y: 0, z: 0 }; TREE_MAX];
    let mut hn = 0usize;
    let mut i = 0usize;
    while i < N_LOGS {
        let p = T_LOGS[i];
        if p.y == hive_y {
            let mut di = 1usize; // east, south, west
            while di < 4 {
                let d = HORIZ4[di];
                if hn < hp.len() {
                    hp[hn] = Pos { x: p.x + d[0], y: p.y, z: p.z + d[2] };
                    hn += 1;
                }
                di += 1;
            }
        }
        i += 1;
    }
    if hn == 0 {
        return;
    }
    let mut i = hn as i32;
    while i > 1 {
        let j = RNG.next_int_bound(i) as usize;
        let tmp = hp[(i - 1) as usize];
        hp[(i - 1) as usize] = hp[j];
        hp[j] = tmp;
        i -= 1;
    }
    let mut hive: Option<Pos> = None;
    let mut k = 0usize;
    while k < hn {
        let p = hp[k];
        let s1 = state_at(p.x, p.y, p.z);
        let s2 = state_at(p.x, p.y, p.z + 1);
        if is_air(s1) && is_air(s2) {
            hive = Some(p);
            break;
        }
        k += 1;
    }
    if let Some(p) = hive {
        let st = state_with(NM_BEE_NEST, &[(NM_FACING, NM_SOUTH)]);
        tree_write_deco(p, st);
        let nb = 2 + RNG.next_int_bound(2);
        let mut q = 0;
        while q < nb {
            RNG.next_int_bound(599);
            q += 1;
        }
    }
}

unsafe fn deco_place_on_ground(node: i32) {
    let provider = nf(node, 1);
    let tries = nf(node, 2);
    let radius = nf(node, 3);
    let height = nf(node, 4);
    if N_LOGS == 0 {
        return;
    }
    let min_y = T_LOGS[0].y;
    let mut min_x = T_LOGS[0].x;
    let mut max_x = T_LOGS[0].x;
    let mut min_z = T_LOGS[0].z;
    let mut max_z = T_LOGS[0].z;
    let mut i = 0usize;
    while i < N_LOGS {
        let p = T_LOGS[i];
        if p.y == min_y {
            if p.x < min_x { min_x = p.x; }
            if p.x > max_x { max_x = p.x; }
            if p.z < min_z { min_z = p.z; }
            if p.z > max_z { max_z = p.z; }
        }
        i += 1;
    }
    let bx0 = min_x - radius;
    let bx1 = max_x + radius;
    let by0 = min_y - height;
    let by1 = min_y + height;
    let bz0 = min_z - radius;
    let bz1 = max_z + radius;
    let mut i = 0;
    while i < tries {
        let x = RNG.next_int_bound(bx1 - bx0 + 1) + bx0;
        let y = RNG.next_int_bound(by1 - by0 + 1) + by0;
        let z = RNG.next_int_bound(bz1 - bz0 + 1) + bz0;
        let ay = y + 1;
        let above_state = state_at(x, ay, z);
        let above_ok = is_air(above_state) || state_name(above_state) == NM_VINE;
        // The JS tree API has no isSolidRender hook, so place_on_ground falls
        // back to boundingBox === 'block' (solid bit), which includes leaves.
        let solid = is_solid(state_at(x, y, z));
        if above_ok && solid && height_at(x, z, 5) <= ay {
            let st = eval_state_provider(provider, &mut RNG, x, ay, z);
            if st >= 0 {
                tree_write_deco(Pos { x, y: ay, z }, st);
            }
        }
        i += 1;
    }
}

unsafe fn deco_cocoa(node: i32) {
    if RNG.next_float() >= dbl(nf(node, 1)) {
        return;
    }
    if N_LOGS == 0 {
        return;
    }
    let tree_y = T_LOGS[0].y;
    let mut i = 0usize;
    while i < N_LOGS {
        let p = T_LOGS[i];
        if p.y - tree_y <= 2 {
            let mut di = 0usize;
            while di < 4 {
                let d = HORIZ4[di];
                let cx = p.x - d[0];
                let cz = p.z - d[2];
                let ok = RNG.next_float() <= 0.25;
                if ok && is_air(state_at(cx, p.y, cz)) {
                    let age = RNG.next_int_bound(3);
                    let base = state_with(NM_COCOA, &[(NM_FACING, horiz_dir_name(di))]);
                    let st = with_int_property(base, NM_AGE, age);
                    tree_write_deco(Pos { x: cx, y: p.y, z: cz }, st);
                }
                di += 1;
            }
        }
        i += 1;
    }
}

unsafe fn deco_trunk_vine(_node: i32) {
    let mut i = 0usize;
    while i < N_LOGS {
        let p = T_LOGS[i];
        if RNG.next_int_bound(3) > 0 && is_air(state_at(p.x - 1, p.y, p.z)) {
            tree_place_vine(Pos { x: p.x - 1, y: p.y, z: p.z }, NM_EAST);
        }
        if RNG.next_int_bound(3) > 0 && is_air(state_at(p.x + 1, p.y, p.z)) {
            tree_place_vine(Pos { x: p.x + 1, y: p.y, z: p.z }, NM_WEST);
        }
        if RNG.next_int_bound(3) > 0 && is_air(state_at(p.x, p.y, p.z - 1)) {
            tree_place_vine(Pos { x: p.x, y: p.y, z: p.z - 1 }, NM_SOUTH);
        }
        if RNG.next_int_bound(3) > 0 && is_air(state_at(p.x, p.y, p.z + 1)) {
            tree_place_vine(Pos { x: p.x, y: p.y, z: p.z + 1 }, NM_NORTH);
        }
        i += 1;
    }
}

unsafe fn add_hanging_vine(p: Pos, prop: i32) {
    tree_place_vine(p, prop);
    let mut y = p.y - 1;
    let mut maxd = 4;
    while maxd > 0 && is_air(state_at(p.x, y, p.z)) {
        tree_place_vine(Pos { x: p.x, y, z: p.z }, prop);
        y -= 1;
        maxd -= 1;
    }
}

unsafe fn deco_leave_vine(node: i32) {
    let prob = dbl(nf(node, 1));
    let mut i = 0usize;
    while i < N_LEAVES {
        let p = T_LEAVES[i];
        if RNG.next_float() < prob && is_air(state_at(p.x - 1, p.y, p.z)) {
            add_hanging_vine(Pos { x: p.x - 1, y: p.y, z: p.z }, NM_EAST);
        }
        if RNG.next_float() < prob && is_air(state_at(p.x + 1, p.y, p.z)) {
            add_hanging_vine(Pos { x: p.x + 1, y: p.y, z: p.z }, NM_WEST);
        }
        if RNG.next_float() < prob && is_air(state_at(p.x, p.y, p.z - 1)) {
            add_hanging_vine(Pos { x: p.x, y: p.y, z: p.z - 1 }, NM_SOUTH);
        }
        if RNG.next_float() < prob && is_air(state_at(p.x, p.y, p.z + 1)) {
            add_hanging_vine(Pos { x: p.x, y: p.y, z: p.z + 1 }, NM_NORTH);
        }
        i += 1;
    }
}

unsafe fn deco_attached_to_leaves(node: i32) {
    let provider = nf(node, 1);
    let dirs_off = nf(node, 2);
    let dirs_n = nf(node, 3);
    let ex_xz = nf(node, 4);
    let ex_y = nf(node, 5);
    let required = nf(node, 6);
    let prob = dbl(nf(node, 7));
    keyset_clear(&mut LOG_HT);
    let mut list = [Pos { x: 0, y: 0, z: 0 }; TREE_MAX];
    let mut n = N_LEAVES.min(TREE_MAX);
    let mut i = 0usize;
    while i < n {
        list[i] = T_LEAVES[i];
        i += 1;
    }
    let mut k = n as i32;
    while k > 1 {
        let j = RNG.next_int_bound(k) as usize;
        let tmp = list[(k - 1) as usize];
        list[(k - 1) as usize] = list[j];
        list[j] = tmp;
        k -= 1;
    }
    if dirs_n <= 0 {
        return;
    }
    let mut i = 0usize;
    while i < n {
        let leaf = list[i];
        let di = int_at(dirs_off, RNG.next_int_bound(dirs_n));
        let dv = TREE_DIRS6[(di & 7) as usize];
        let p = Pos { x: leaf.x + dv[0], y: leaf.y + dv[1], z: leaf.z + dv[2] };
        if keyset_has(&LOG_HT, pos_key(&p)) {
            i += 1;
            continue;
        }
        if !(RNG.next_float() < prob) {
            i += 1;
            continue;
        }
        let mut ok = true;
        let mut j = 1;
        while j <= required {
            let q = Pos {
                x: leaf.x + dv[0] * j,
                y: leaf.y + dv[1] * j,
                z: leaf.z + dv[2] * j,
            };
            if is_air(state_at(q.x, q.y, q.z)) {
                j += 1;
                continue;
            }
            ok = false;
            break;
        }
        if !ok {
            i += 1;
            continue;
        }
        let mut dx = -ex_xz;
        while dx <= ex_xz {
            let mut dy = -ex_y;
            while dy <= ex_y {
                let mut dz = -ex_xz;
                while dz <= ex_xz {
                    let q = Pos { x: p.x + dx, y: p.y + dy, z: p.z + dz };
                    keyset_add(&mut LOG_HT, pos_key(&q));
                    dz += 1;
                }
                dy += 1;
            }
            dx += 1;
        }
        let st = eval_state_provider(provider, &mut RNG, p.x, p.y, p.z);
        if st >= 0 {
            tree_write_deco(p, st);
        }
        i += 1;
    }
}

unsafe fn alter_ground_at(provider: i32, p: Pos) {
    let mut dy = 2;
    while dy >= -3 {
        let cursor = Pos { x: p.x, y: p.y + dy, z: p.z };
        let st = eval_state_provider(provider, &mut RNG, cursor.x, cursor.y, cursor.z);
        if st >= 0 {
            tree_write_deco(cursor, st);
            break;
        }
        if !is_air(state_at(cursor.x, cursor.y, cursor.z)) && dy < 0 {
            break;
        }
        dy -= 1;
    }
}

unsafe fn alter_ground_circle(provider: i32, p: Pos) {
    let mut xx = -2;
    while xx <= 2 {
        let mut zz = -2;
        while zz <= 2 {
            if !(abs_i(xx) == 2 && abs_i(zz) == 2) {
                alter_ground_at(provider, Pos { x: p.x + xx, y: p.y, z: p.z + zz });
            }
            zz += 1;
        }
        xx += 1;
    }
}

unsafe fn deco_alter_ground(node: i32) {
    let provider = nf(node, 1);
    if N_LOGS == 0 {
        return;
    }
    let min_y = T_LOGS[0].y;
    let mut i = 0usize;
    while i < N_LOGS {
        let p = T_LOGS[i];
        if p.y == min_y {
            alter_ground_circle(provider, Pos { x: p.x - 1, y: p.y, z: p.z - 1 });
            alter_ground_circle(provider, Pos { x: p.x + 2, y: p.y, z: p.z - 1 });
            alter_ground_circle(provider, Pos { x: p.x - 1, y: p.y, z: p.z + 2 });
            alter_ground_circle(provider, Pos { x: p.x + 2, y: p.y, z: p.z + 2 });
            let mut j = 0;
            while j < 5 {
                let placement = RNG.next_int_bound(64);
                let xx = placement % 8;
                let zz = placement / 8;
                if !(xx != 0 && xx != 7 && zz != 0 && zz != 7) {
                    alter_ground_circle(
                        provider, Pos { x: p.x - 3 + xx, y: p.y, z: p.z - 3 + zz });
                }
                j += 1;
            }
        }
        i += 1;
    }
}

unsafe fn foliage_dispatch(
    fol: i32, tree_h: i32, att: Att, foliage_height: i32, leaf_r: i32,
) {
    let off = eval_int(nf(fol, 2), &mut RNG);
    match node_kind(fol) {
        K_FOL_CHERRY | K_FOL_BUSH | K_FOL_RANDOM_SPREAD => {
            foliage_create2(fol, tree_h, att, foliage_height, leaf_r, off)
        }
        K_FOL_POPLAR => foliage_poplar(fol, att, foliage_height, leaf_r, off),
        _ => foliage_create(fol, tree_h, att, foliage_height, leaf_r, off),
    }
}

unsafe fn eval_tree(node: i32, origin: Pos) -> bool {
    let trunk = nf(node, 1);
    let fol = nf(node, 2);
    let size = nf(node, 3);
    TC_TRUNK = trunk;
    TC_FOLIAGE = fol;
    TC_SIZE = size;
    TC_TRUNK_PROV = nf(node, 6);
    TC_FOL_PROV = nf(node, 7);
    TC_BELOW_PROV = nf(node, 8);
    TC_IGNORE_VINES = nf(node, 9) != 0;
    TC_DECO_OFF = nf(node, 4);
    TC_DECO_N = nf(node, 5);
    N_LOGS = 0;
    N_LEAVES = 0;
    N_DECOS = 0;
    N_ROOTS = 0;
    ATT_N = 0;
    keyset_clear(&mut LOG_HT);
    keyset_clear(&mut LEAF_HT);

    let tree_height = tree_get_height(trunk);
    let foliage_height = foliage_height(fol, tree_height);
    let trunk_height = tree_height - foliage_height;
    let leaf_radius = foliage_radius(fol, trunk_height);
    let min_y = origin.y;
    let max_y = origin.y + tree_height + 1;
    let max_world_y = W_MIN_Y + W_HEIGHT - 1;
    if min_y < W_MIN_Y + 1 || max_y > max_world_y + 1 {
        return false;
    }
    let mut clipped = tree_height;
    let mut y = 0;
    while y <= tree_height + 1 {
        let r = match node_kind(size) {
            K_SIZE_TWO_LAYERS => if y < nf(size, 1) { nf(size, 2) } else { nf(size, 3) },
            K_SIZE_THREE_LAYERS => {
                if y < nf(size, 1) {
                    nf(size, 2)
                } else if y >= tree_height - nf(size, 5) {
                    nf(size, 3)
                } else {
                    nf(size, 6)
                }
            }
            _ => 0,
        };
        let mut blocked = false;
        let mut x = -r;
        while x <= r {
            let mut z = -r;
            while z <= r {
                let p = Pos { x: origin.x + x, y: origin.y + y, z: origin.z + z };
                if !(free_tree_pos(p) && (TC_IGNORE_VINES || !is_vine_pos2(p))) {
                    blocked = true;
                    break;
                }
                z += 1;
            }
            if blocked {
                break;
            }
            x += 1;
        }
        if blocked {
            clipped = y - 2;
            break;
        }
        y += 1;
    }
    if clipped < tree_height {
        let min_clipped = nf(size, 4);
        if min_clipped == -10000 || clipped < min_clipped {
            return false;
        }
    }
    ATT_N = 0;
    tree_place_trunk(trunk, clipped, origin);
    let mut i = 0usize;
    while i < ATT_N {
        let att = ATT[i];
        foliage_dispatch(fol, clipped, att, foliage_height, leaf_radius);
        i += 1;
    }
    if N_LOGS == 0 && N_LEAVES == 0 {
        return false;
    }
    // updateLeaves consumes the original trunk HashSet order.
    hash_order(&T_LOGS, N_LOGS, &mut LEAF_LOGS);
    let leaf_logs_n = N_LOGS;
    if TC_DECO_N > 0 {
        hash_order(&T_LOGS, N_LOGS, &mut ORDER_A);
        sort_by_y_stable(&mut ORDER_A, N_LOGS);
        let mut i = 0;
        while i < N_LOGS {
            T_LOGS[i] = ORDER_A[i];
            i += 1;
        }
        hash_order(&T_LEAVES, N_LEAVES, &mut ORDER_A);
        sort_by_y_stable(&mut ORDER_A, N_LEAVES);
        let mut i = 0;
        while i < N_LEAVES {
            T_LEAVES[i] = ORDER_A[i];
            i += 1;
        }
        let mut i = 0;
        while i < TC_DECO_N {
            let dn = int_at(TC_DECO_OFF, i);
            match node_kind(dn) {
                K_DECO_BEEHIVE => deco_beehive(dn),
                K_DECO_PLACE_ON_GROUND => deco_place_on_ground(dn),
                K_DECO_COCOA => deco_cocoa(dn),
                K_DECO_TRUNK_VINE => deco_trunk_vine(dn),
                K_DECO_LEAVE_VINE => deco_leave_vine(dn),
                K_DECO_ATTACHED_TO_LEAVES => deco_attached_to_leaves(dn),
                K_DECO_ALTER_GROUND => deco_alter_ground(dn),
                _ => {}
            }
            i += 1;
        }
    }
    let mut min_x = i32::MAX;
    let mut max_x = i32::MIN;
    let mut min_bb_y = i32::MAX;
    let mut max_bb_y = i32::MIN;
    let mut min_z = i32::MAX;
    let mut max_z = i32::MIN;
    let mut n = 0usize;
    let mut i = 0usize;
    while i < N_LOGS {
        let p = T_LOGS[i];
        if p.x < min_x { min_x = p.x; }
        if p.x > max_x { max_x = p.x; }
        if p.y < min_bb_y { min_bb_y = p.y; }
        if p.y > max_bb_y { max_bb_y = p.y; }
        if p.z < min_z { min_z = p.z; }
        if p.z > max_z { max_z = p.z; }
        n += 1;
        i += 1;
    }
    let mut i = 0usize;
    while i < N_LEAVES {
        let p = T_LEAVES[i];
        if p.x < min_x { min_x = p.x; }
        if p.x > max_x { max_x = p.x; }
        if p.y < min_bb_y { min_bb_y = p.y; }
        if p.y > max_bb_y { max_bb_y = p.y; }
        if p.z < min_z { min_z = p.z; }
        if p.z > max_z { max_z = p.z; }
        n += 1;
        i += 1;
    }
    let mut i = 0usize;
    while i < N_DECOS {
        let p = T_DECOS[i];
        if p.x < min_x { min_x = p.x; }
        if p.x > max_x { max_x = p.x; }
        if p.y < min_bb_y { min_bb_y = p.y; }
        if p.y > max_bb_y { max_bb_y = p.y; }
        if p.z < min_z { min_z = p.z; }
        if p.z > max_z { max_z = p.z; }
        n += 1;
        i += 1;
    }
    if n == 0 {
        return false;
    }
    update_leaves(
        Pos { x: min_x, y: min_bb_y, z: min_z },
        Pos { x: max_x, y: max_bb_y, z: max_z },
        leaf_logs_n,
    );
    true
}

unsafe fn lake_border(g: &[u8; 2048], xx: i32, zz: i32, yy: i32) -> bool {
    if g[((xx * 16 + zz) * 8 + yy) as usize] != 0 {
        return false;
    }
    (xx < 15 && g[(((xx + 1) * 16 + zz) * 8 + yy) as usize] != 0)
        || (xx > 0 && g[(((xx - 1) * 16 + zz) * 8 + yy) as usize] != 0)
        || (zz < 15 && g[((xx * 16 + zz + 1) * 8 + yy) as usize] != 0)
        || (zz > 0 && g[((xx * 16 + (zz - 1)) * 8 + yy) as usize] != 0)
        || (yy < 7 && g[((xx * 16 + zz) * 8 + yy + 1) as usize] != 0)
        || (yy > 0 && g[((xx * 16 + zz) * 8 + (yy - 1)) as usize] != 0)
}

unsafe fn eval_lake(node: i32, origin0: Pos) -> bool {
    if origin0.y <= W_MIN_Y + 4 {
        return false;
    }
    let ox = origin0.x - 8;
    let oy = origin0.y - 4;
    let oz = origin0.z - 8;
    let mut grid = [0u8; 2048];
    let spots = RNG.next_int_bound(4) + 4;
    let mut s = 0;
    while s < spots {
        let xr = RNG.next_double() * 6.0 + 3.0;
        let yr = RNG.next_double() * 4.0 + 2.0;
        let zr = RNG.next_double() * 6.0 + 3.0;
        let xp = RNG.next_double() * (16.0 - xr - 2.0) + 1.0 + xr / 2.0;
        let yp = RNG.next_double() * (8.0 - yr - 4.0) + 2.0 + yr / 2.0;
        let zp = RNG.next_double() * (16.0 - zr - 2.0) + 1.0 + zr / 2.0;
        let mut xx = 1;
        while xx < 15 {
            let mut zz = 1;
            while zz < 15 {
                let mut yy = 1;
                while yy < 7 {
                    let xd = (xx as f64 - xp) / (xr / 2.0);
                    let yd = (yy as f64 - yp) / (yr / 2.0);
                    let zd = (zz as f64 - zp) / (zr / 2.0);
                    if xd * xd + yd * yd + zd * zd < 1.0 {
                        grid[((xx * 16 + zz) * 8 + yy) as usize] = 1;
                    }
                    yy += 1;
                }
                zz += 1;
            }
            xx += 1;
        }
        s += 1;
    }
    let fluid = eval_state_provider(nf(node, 1), &mut RNG, ox, oy, oz);
    let mut xx = 0;
    while xx < 16 {
        let mut zz = 0;
        while zz < 16 {
            let mut yy = 0;
            while yy < 8 {
                if lake_border(&grid, xx, zz, yy) {
                    let state = state_at(ox + xx, oy + yy, oz + zz);
                    if yy >= 4 && fluid_of(state) != 0 {
                        return false;
                    }
                    if yy < 4 && !is_solid(state) && state != fluid {
                        return false;
                    }
                    if !test_block_predicate(nf(node, 3), ox + xx, oy + yy, oz + zz) {
                        return false;
                    }
                }
                yy += 1;
            }
            zz += 1;
        }
        xx += 1;
    }
    let air = default_block_state(find_str("cave_air"));
    xx = 0;
    while xx < 16 {
        let mut zz = 0;
        while zz < 16 {
            let mut yy = 0;
            while yy < 8 {
                if grid[((xx * 16 + zz) * 8 + yy) as usize] != 0 {
                    if test_block_predicate(nf(node, 4), ox + xx, oy + yy, oz + zz) {
                        let place_air = yy >= 4;
                        set_state(ox + xx, oy + yy, oz + zz, if place_air { air } else { fluid });
                    }
                }
                yy += 1;
            }
            zz += 1;
        }
        xx += 1;
    }
    let barrier = eval_state_provider(nf(node, 2), &mut RNG, ox, oy, oz);
    let bn = if barrier < 0 { find_str("air") } else { state_name(barrier) };
    let is_air_name = bn == find_str("air") || bn == find_str("cave_air") || bn == find_str("void_air");
    if !is_air_name {
        let mut xx = 0;
        while xx < 16 {
            let mut zz = 0;
            while zz < 16 {
                let mut yy = 0;
                while yy < 8 {
                    if lake_border(&grid, xx, zz, yy) {
                        let mut skip = false;
                        if yy >= 4 && RNG.next_int_bound(2) == 0 {
                            skip = true;
                        }
                        if !skip {
                            let px = ox + xx;
                            let py = oy + yy;
                            let pz = oz + zz;
                            if is_solid(state_at(px, py, pz))
                                && test_block_predicate(nf(node, 5), px, py, pz)
                            {
                                set_state(px, py, pz, barrier);
                            }
                        }
                    }
                    yy += 1;
                }
                zz += 1;
            }
            xx += 1;
        }
    }
    true
}

unsafe fn eval_huge_mushroom(node: i32, origin: Pos) -> bool {
    let red = nf(node, 1) != 0;
    let foliage_radius = nf(node, 2);
    let can_place_on = nf(node, 3);
    let cap_provider = nf(node, 4);
    let stem_provider = nf(node, 5);
    let h = RNG.next_int_bound(3) + 4;
    let tree_height = if RNG.next_int_bound(12) == 0 { h * 2 } else { h };
    if origin.y < W_MIN_Y + 1 || origin.y + tree_height + 1 > W_MIN_Y + W_HEIGHT - 1 {
        return false;
    }
    if !test_block_predicate(can_place_on, origin.x, origin.y - 1, origin.z) {
        return false;
    }
    let mut dy = 0;
    while dy <= tree_height {
        let r = if red {
            if dy >= -4 && dy <= -1 { foliage_radius } else { 0 }
        } else if dy <= 3 {
            0
        } else {
            foliage_radius
        };
        let mut dx = -r;
        while dx <= r {
            let mut dz = -r;
            while dz <= r {
                let st = state_at(origin.x + dx, origin.y + dy, origin.z + dz);
                if !(is_air(st) || state_tag(st, TAG_LEAVES)) {
                    return false;
                }
                dz += 1;
            }
            dx += 1;
        }
        dy += 1;
    }

    if red {
        let names = [NM_UP, NM_WEST, NM_EAST, NM_NORTH, NM_SOUTH];
        let mut cdy = tree_height - 3;
        while cdy <= tree_height {
            let radius = if cdy < tree_height { foliage_radius } else { foliage_radius - 1 };
            let center = foliage_radius - 2;
            let mut dx = -radius;
            while dx <= radius {
                let mut dz = -radius;
                while dz <= radius {
                    let min_x = dx == -radius;
                    let max_x = dx == radius;
                    let min_z = dz == -radius;
                    let max_z = dz == radius;
                    let x_edge = min_x || max_x;
                    let z_edge = min_z || max_z;
                    if !(cdy < tree_height && x_edge == z_edge) {
                        let mut st = eval_state_provider(
                            cap_provider, &mut RNG, origin.x, origin.y, origin.z);
                        if st >= 0 {
                            if huge_has_all(st, &names) {
                                st = huge_set_if(st, NM_UP, cdy >= tree_height - 1);
                                st = huge_set_if(st, NM_WEST, dx < -center);
                                st = huge_set_if(st, NM_EAST, dx > center);
                                st = huge_set_if(st, NM_NORTH, dz < -center);
                                st = huge_set_if(st, NM_SOUTH, dz > center);
                            }
                            huge_place_one(origin.x + dx, origin.y + cdy, origin.z + dz, st);
                        }
                    }
                    dz += 1;
                }
                dx += 1;
            }
            cdy += 1;
        }
    } else {
        let names = [NM_WEST, NM_EAST, NM_NORTH, NM_SOUTH];
        let mut dx = -foliage_radius;
        while dx <= foliage_radius {
            let mut dz = -foliage_radius;
            while dz <= foliage_radius {
                let min_x = dx == -foliage_radius;
                let max_x = dx == foliage_radius;
                let min_z = dz == -foliage_radius;
                let max_z = dz == foliage_radius;
                let x_edge = min_x || max_x;
                let z_edge = min_z || max_z;
                if !(x_edge && z_edge) {
                    let west = min_x || (z_edge && dx == 1 - foliage_radius);
                    let east = max_x || (z_edge && dx == foliage_radius - 1);
                    let north = min_z || (x_edge && dz == 1 - foliage_radius);
                    let south = max_z || (x_edge && dz == foliage_radius - 1);
                    let mut st = eval_state_provider(
                        cap_provider, &mut RNG, origin.x, origin.y, origin.z);
                    if st >= 0 {
                        if huge_has_all(st, &names) {
                            st = huge_set_if(st, NM_WEST, west);
                            st = huge_set_if(st, NM_EAST, east);
                            st = huge_set_if(st, NM_NORTH, north);
                            st = huge_set_if(st, NM_SOUTH, south);
                        }
                        huge_place_one(origin.x + dx, origin.y + tree_height, origin.z + dz, st);
                    }
                }
                dz += 1;
            }
            dx += 1;
        }
    }
    let mut tdy = 0;
    while tdy < tree_height {
        let st = eval_state_provider(stem_provider, &mut RNG, origin.x, origin.y, origin.z);
        if st >= 0 {
            huge_place_one(origin.x, origin.y + tdy, origin.z, st);
        }
        tdy += 1;
    }
    true
}

unsafe fn eval_monster_room(_node: i32, origin: Pos) -> bool {
    let air = default_block_state(find_str("cave_air"));
    let cobble = default_block_state(NM_COBBLESTONE);
    let mossy = default_block_state(NM_MOSSY_COBBLESTONE);
    let chest = default_block_state(NM_CHEST);
    let spawner = default_block_state(NM_SPAWNER);
    let xr = RNG.next_int_bound(2) + 2;
    let zr = RNG.next_int_bound(2) + 2;
    let min_x = -xr - 1;
    let max_x = xr + 1;
    let min_z = -zr - 1;
    let max_z = zr + 1;
    let mut holes = 0;
    let mut dx = min_x;
    while dx <= max_x {
        let mut dy = -1;
        while dy <= 4 {
            let mut dz = min_z;
            while dz <= max_z {
                let x = origin.x + dx;
                let y = origin.y + dy;
                let z = origin.z + dz;
                let solid = is_solid(state_at(x, y, z));
                if dy == -1 && !solid {
                    return false;
                }
                if dy == 4 && !solid {
                    return false;
                }
                if (dx == min_x || dx == max_x || dz == min_z || dz == max_z)
                    && dy == 0
                    && is_air(state_at(x, y, z))
                    && is_air(state_at(x, y + 1, z))
                {
                    holes += 1;
                }
                dz += 1;
            }
            dy += 1;
        }
        dx += 1;
    }
    if holes < 1 || holes > 5 {
        return false;
    }
    let mut dx = min_x;
    while dx <= max_x {
        let mut dy = 3;
        while dy >= -1 {
            let mut dz = min_z;
            while dz <= max_z {
                let x = origin.x + dx;
                let y = origin.y + dy;
                let z = origin.z + dz;
                let wall_state = state_at(x, y, z);
                if dx == min_x || dy == -1 || dz == min_z || dx == max_x || dy == 4 || dz == max_z {
                    if y >= W_MIN_Y && !is_solid(state_at(x, y - 1, z)) {
                        if !state_tag(state_at(x, y, z), TAG_FEATURES_CANNOT_REPLACE) {
                            set_state(x, y, z, air);
                        }
                        dz += 1;
                        continue;
                    }
                    if !is_solid(wall_state) || state_name(wall_state) == NM_CHEST {
                        dz += 1;
                        continue;
                    }
                    if dy == -1 && RNG.next_int_bound(4) != 0 {
                        if !state_tag(wall_state, TAG_FEATURES_CANNOT_REPLACE) {
                            set_state(x, y, z, mossy);
                        }
                        dz += 1;
                        continue;
                    }
                    if !state_tag(wall_state, TAG_FEATURES_CANNOT_REPLACE) {
                        set_state(x, y, z, cobble);
                    }
                    dz += 1;
                    continue;
                }
                let nm = state_name(wall_state);
                if nm != NM_CHEST && nm != NM_SPAWNER {
                    if !state_tag(wall_state, TAG_FEATURES_CANNOT_REPLACE) {
                        set_state(x, y, z, air);
                    }
                }
                dz += 1;
            }
            dy -= 1;
        }
        dx += 1;
    }
    let mut cc = 0;
    while cc < 2 {
        let mut i = 0;
        let mut placed_chest = false;
        while i < 3 {
            let x = origin.x + RNG.next_int_bound(xr * 2 + 1) - xr;
            let z = origin.z + RNG.next_int_bound(zr * 2 + 1) - zr;
            let y = origin.y;
            if !is_air(state_at(x, y, z)) {
                i += 1;
                continue;
            }
            let mut walls = 0;
            let dv = [[0, -1], [0, 1], [-1, 0], [1, 0]];
            let mut di = 0;
            while di < 4 {
                if is_solid(state_at(x + dv[di][0], y, z + dv[di][1])) {
                    walls += 1;
                }
                di += 1;
            }
            if walls != 1 {
                i += 1;
                continue;
            }
            if !state_tag(state_at(x, y, z), TAG_FEATURES_CANNOT_REPLACE) {
                set_state(x, y, z, chest);
            }
            placed_chest = true;
            break;
        }
        if placed_chest {
            break;
        }
        cc += 1;
    }
    if !state_tag(state_at(origin.x, origin.y, origin.z), TAG_FEATURES_CANNOT_REPLACE) {
        set_state(origin.x, origin.y, origin.z, spawner);
    }
    true
}

// ---- fallen trees ---------------------------------------------------------
const HORIZ_DS263: [[i32; 3]; 4] = [[0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

unsafe fn fallen_set(p: Pos, st: i32) {
    if st >= 0 {
        set_state(p.x, p.y, p.z, st);
    }
}

unsafe fn fallen_place_log(provider: i32, p: Pos, axis: i32) -> Pos {
    let mut st = eval_state_provider(provider, &mut RNG, p.x, p.y, p.z);
    if axis >= 0 && st >= 0 {
        st = state_with_prop(st, NM_AXIS, axis);
    }
    fallen_set(p, st);
    p
}

unsafe fn fallen_dir_name_of(v: [i32; 3]) -> i32 {
    let mut i = 0;
    while i < 6 {
        if DIR_VEC[i][0] == v[0] && DIR_VEC[i][1] == v[1] && DIR_VEC[i][2] == v[2] {
            return match i {
                0 => NM_UP,
                1 => NM_DOWN,
                2 => NM_NORTH,
                3 => NM_SOUTH,
                4 => NM_WEST,
                _ => NM_EAST,
            };
        }
        i += 1;
    }
    NM_UP
}

unsafe fn fallen_is_mushroom(p: Pos) -> bool {
    state_name(state_at(p.x, p.y, p.z)) == NM_SHELF_MUSHROOM
}

unsafe fn fallen_water_nearby(p: Pos) -> bool {
    fluid_of(state_at(p.x, p.y, p.z)) == 1
        || fluid_of(state_at(p.x + 1, p.y, p.z)) == 1
        || fluid_of(state_at(p.x - 1, p.y, p.z)) == 1
        || fluid_of(state_at(p.x, p.y, p.z - 1)) == 1
        || fluid_of(state_at(p.x, p.y, p.z + 1)) == 1
}

unsafe fn fallen_adjacent_mushroom(p: Pos) -> bool {
    let mut i = 0;
    while i < 4 {
        let v = HORIZ_DS263[i];
        if fallen_is_mushroom(Pos { x: p.x + v[0], y: p.y, z: p.z + v[2] }) {
            return true;
        }
        i += 1;
    }
    false
}

unsafe fn fallen_place_mushroom(p: Pos, facing: i32) {
    let age = RNG.next_int_bound(2);
    let st = state_with(NM_SHELF_MUSHROOM, &[(NM_FACING, facing)]);
    fallen_set(p, with_int_property(st, NM_AGE, age));
}

unsafe fn fallen_deco(node: i32, logs: &[Pos], n: usize) {
    match node_kind(node) {
        K_FDECO_ATTACHED_TO_LOGS => {
            let provider = nf(node, 1);
            let dirs_off = nf(node, 2);
            let dirs_n = nf(node, 3);
            let prob = dbl(nf(node, 4));
            let mut list = [Pos { x: 0, y: 0, z: 0 }; 256];
            let cnt = n.min(256);
            let mut i = 0usize;
            while i < cnt {
                list[i] = logs[i];
                i += 1;
            }
            let mut k = cnt as i32;
            while k > 1 {
                let j = RNG.next_int_bound(k) as usize;
                let tmp = list[(k - 1) as usize];
                list[(k - 1) as usize] = list[j];
                list[j] = tmp;
                k -= 1;
            }
            if dirs_n <= 0 {
                return;
            }
            let mut i = 0usize;
            while i < cnt {
                let lp = list[i];
                let di = int_at(dirs_off, RNG.next_int_bound(dirs_n));
                let v = DIR_VEC[(di & 7) as usize];
                let p = Pos { x: lp.x + v[0], y: lp.y + v[1], z: lp.z + v[2] };
                let roll = RNG.next_float();
                if roll <= prob && is_air(state_at(p.x, p.y, p.z)) {
                    let st = eval_state_provider(provider, &mut RNG, p.x, p.y, p.z);
                    fallen_set(p, st);
                }
                i += 1;
            }
        }
        K_FDECO_TRUNK_VINE => {
            let mut i = 0usize;
            while i < n {
                let p = logs[i];
                if RNG.next_int_bound(3) > 0 && is_air(state_at(p.x - 1, p.y, p.z)) {
                    fallen_set(Pos { x: p.x - 1, y: p.y, z: p.z },
                        state_with(NM_VINE, &[(NM_EAST, NM_TRUE)]));
                }
                if RNG.next_int_bound(3) > 0 && is_air(state_at(p.x + 1, p.y, p.z)) {
                    fallen_set(Pos { x: p.x + 1, y: p.y, z: p.z },
                        state_with(NM_VINE, &[(NM_WEST, NM_TRUE)]));
                }
                if RNG.next_int_bound(3) > 0 && is_air(state_at(p.x, p.y, p.z - 1)) {
                    fallen_set(Pos { x: p.x, y: p.y, z: p.z - 1 },
                        state_with(NM_VINE, &[(NM_SOUTH, NM_TRUE)]));
                }
                if RNG.next_int_bound(3) > 0 && is_air(state_at(p.x, p.y, p.z + 1)) {
                    fallen_set(Pos { x: p.x, y: p.y, z: p.z + 1 },
                        state_with(NM_VINE, &[(NM_NORTH, NM_TRUE)]));
                }
                i += 1;
            }
        }
        K_FDECO_SHELF_MUSHROOM => {
            let prob = dbl(nf(node, 1));
            if RNG.next_float() >= prob {
                return;
            }
            if n == 0 {
                return;
            }
            let fallen = logs[0].y == logs[n - 1].y;
            if fallen {
                let first = logs[0];
                let last = logs[n - 1];
                let dirs: [[i32; 3]; 2] = if first.x != last.x {
                    [[0, 0, -1], [0, 0, 1]]
                } else {
                    [[1, 0, 0], [-1, 0, 0]]
                };
                let dir_names = if first.x != last.x {
                    [NM_NORTH, NM_SOUTH]
                } else {
                    [NM_EAST, NM_WEST]
                };
                let mut i = 0usize;
                while i < n {
                    let lp = logs[i];
                    let mut di = 0usize;
                    while di < 2 {
                        if RNG.next_float() <= 0.25 {
                            let v = dirs[di];
                            let p = Pos { x: lp.x + v[0], y: lp.y, z: lp.z + v[2] };
                            if is_solid(state_at(p.x, p.y, p.z)) || fallen_water_nearby(p) {
                                di += 1;
                                continue;
                            }
                            if fallen_adjacent_mushroom(p) || fallen_adjacent_mushroom(lp) {
                                di += 1;
                                continue;
                            }
                            fallen_place_mushroom(p, dir_names[di]);
                        }
                        di += 1;
                    }
                    i += 1;
                }
            } else {
                let first_dir = HORIZ_DS263[RNG.next_int_bound(4) as usize];
                let dirs: [[i32; 3]; 2] = [
                    first_dir,
                    [-first_dir[2], 0, first_dir[0]],
                ];
                let base_y = logs[0].y;
                let mut i = 0usize;
                while i < n {
                    let lp = logs[i];
                    let dy = lp.y - base_y;
                    if dy >= 1 && dy <= 4 {
                        let mut di = 0usize;
                        while di < 2 {
                            let v = dirs[di];
                            if RNG.next_float() <= 0.25 {
                                let p = Pos { x: lp.x + v[0], y: lp.y, z: lp.z + v[2] };
                                if !is_solid(state_at(p.x, p.y, p.z))
                                    && !fallen_water_nearby(p)
                                    && !fallen_is_mushroom(Pos { x: p.x, y: p.y - 1, z: p.z })
                                {
                                    fallen_place_mushroom(p, fallen_dir_name_of(v));
                                    break;
                                }
                            }
                            di += 1;
                        }
                    }
                    i += 1;
                }
            }
        }
        _ => {}
    }
}

unsafe fn fallen_run_decorators(
    dec_off: i32, dec_n: i32, input: &[Pos], input_n: usize,
) {
    if dec_n <= 0 {
        return;
    }
    let mut dedup = [Pos { x: 0, y: 0, z: 0 }; 256];
    let mut dn = 0usize;
    let mut i = 0usize;
    while i < input_n {
        let p = input[i];
        let k = pos_key(&p);
        let mut seen = false;
        let mut j = 0usize;
        while j < dn {
            if pos_key(&dedup[j]) == k {
                seen = true;
                break;
            }
            j += 1;
        }
        if !seen && dn < 256 {
            dedup[dn] = p;
            dn += 1;
        }
        i += 1;
    }
    let mut ordered = [Pos { x: 0, y: 0, z: 0 }; 256];
    hash_order(&dedup, dn, &mut ordered);
    sort_by_y_stable(&mut ordered, dn);
    let mut i = 0;
    while i < dec_n {
        let dn_node = int_at(dec_off, i);
        fallen_deco(dn_node, &ordered, dn);
        i += 1;
    }
}

unsafe fn eval_fallen(node: i32, origin: Pos) -> bool {
    let trunk_provider = nf(node, 1);
    let log_length = nf(node, 2);
    let stump_off = nf(node, 3);
    let stump_n = nf(node, 4);
    let log_off = nf(node, 5);
    let log_n = nf(node, 6);
    let stump = fallen_place_log(trunk_provider, origin, -1);
    let single = [stump];
    fallen_run_decorators(stump_off, stump_n, &single, 1);
    let dir = HORIZ_DS263[RNG.next_int_bound(4) as usize];
    let log_len = eval_int(log_length, &mut RNG) - 2;
    let off_a = 2 + RNG.next_int_bound(2);
    let off_b = 2 + RNG.next_int_bound(2);
    let mut start = Pos {
        x: origin.x + dir[0] * off_a,
        y: origin.y + 1,
        z: origin.z + dir[2] * off_b,
    };
    let mut i = 0;
    while i < 6 {
        let s = state_at(start.x, start.y, start.z);
        let ok = (is_air(s) || state_tag(s, TAG_REPLACEABLE_BY_TREES))
            && is_solid(state_at(start.x, start.y - 1, start.z));
        if ok {
            break;
        }
        start.y -= 1;
        i += 1;
    }
    let mut gap = 0;
    let mut ok = true;
    let mut cur = start;
    let mut i = 0;
    while i < log_len {
        let s = state_at(cur.x, cur.y, cur.z);
        if !(is_air(s) || state_tag(s, TAG_REPLACEABLE_BY_TREES)) {
            ok = false;
            break;
        }
        if !is_solid(state_at(cur.x, cur.y - 1, cur.z)) {
            gap += 1;
            if gap > 2 {
                ok = false;
                break;
            }
        } else {
            gap = 0;
        }
        cur.x += dir[0];
        cur.y += dir[1];
        cur.z += dir[2];
        i += 1;
    }
    if ok {
        let axis = if dir[0] != 0 { NM_X } else { NM_Z };
        let mut placed = [Pos { x: 0, y: 0, z: 0 }; 256];
        let mut pn = 0usize;
        cur = start;
        let mut i = 0;
        while i < log_len {
            placed[pn] = fallen_place_log(trunk_provider, cur, axis);
            pn += 1;
            cur.x += dir[0];
            cur.y += dir[1];
            cur.z += dir[2];
            i += 1;
        }
        fallen_run_decorators(log_off, log_n, &placed, pn);
    }
    true
}

unsafe fn huge_place_one(x: i32, y: i32, z: i32, st: i32) {
    let cur = state_at(x, y, z);
    if is_air(cur) || state_tag(cur, TAG_REPLACEABLE_BY_MUSHROOMS) {
        set_state(x, y, z, st);
    }
}
unsafe fn huge_has_all(st: i32, names: &[i32]) -> bool {
    let bid = state_block(st);
    let mut i = 0;
    while i < names.len() {
        if !block_has_prop(bid, names[i]) {
            return false;
        }
        i += 1;
    }
    true
}
unsafe fn huge_set_if(st: i32, name: i32, if_true: bool) -> i32 {
    if block_has_prop(state_block(st), name) {
        state_with_prop(st, name, if if_true { NM_TRUE } else { NM_FALSE })
    } else {
        st
    }
}

// ---- geodes: legacy random, Perlin noise, geode feature -------------------
struct LegacyRand263 {
    seed: u64,
}

impl LegacyRand263 {
    fn new(seed: u64) -> LegacyRand263 {
        LegacyRand263 { seed: (seed ^ 0x0005DEECE66D) & 0xFFFF_FFFF_FFFF }
    }
    fn next(&mut self, bits: u32) -> i32 {
        self.seed = self.seed.wrapping_mul(25214903917).wrapping_add(11) & 0xFFFF_FFFF_FFFF;
        let sh = 48 - bits;
        let v = (self.seed >> sh) as u32;
        if bits == 32 {
            v as i32
        } else {
            (v & ((1u32 << bits) - 1)) as i32
        }
    }
    fn next_int_bound(&mut self, bound: i32) -> i32 {
        if bound <= 0 {
            return 0;
        }
        if bound & (bound - 1) == 0 {
            let v = ((bound as i64) * (self.next(31) as i64)) >> 31;
            return v as i32;
        }
        loop {
            let sample = self.next(31);
            let modulo = sample % bound;
            if sample - modulo + (bound - 1) >= 0 {
                return modulo;
            }
        }
    }
    fn next_long(&mut self) -> u64 {
        let upper = self.next(32) as i64;
        let lower = self.next(32) as i64;
        ((upper << 32).wrapping_add(lower)) as u64
    }
    fn next_double(&mut self) -> f64 {
        let upper = self.next(26) as i64;
        let lower = self.next(27) as i64;
        (((upper << 27) + lower) as f64) / 9007199254740992.0
    }
}

fn f263(v: f64) -> f64 {
    (v as f32) as f64
}
fn fadd263(a: f64, b: f64) -> f64 {
    f263(a + b)
}
fn fsub263(a: f64, b: f64) -> f64 {
    f263(a - b)
}
fn fmul263(a: f64, b: f64) -> f64 {
    f263(a * b)
}
fn flerp263(a: f64, b: f64, t: f64) -> f64 {
    fadd263(a, fmul263(t, fsub263(b, a)))
}
fn flerp2_263(d1: f64, d2: f64, v00: f64, v10: f64, v01: f64, v11: f64) -> f64 {
    flerp263(flerp263(v00, v10, d1), flerp263(v01, v11, d1), d2)
}
fn flerp3_263(
    dx: f64, dy: f64, dz: f64,
    v000: f64, v100: f64, v010: f64, v110: f64,
    v001: f64, v101: f64, v011: f64, v111: f64,
) -> f64 {
    flerp263(
        flerp2_263(dx, dy, v000, v100, v010, v110),
        flerp2_263(dx, dy, v001, v101, v011, v111),
        dz,
    )
}
fn smoothstep263(t: f64) -> f64 {
    let t2 = fmul263(t, t);
    let t3 = fmul263(t2, t);
    let u = fsub263(fmul263(t, 6.0), 15.0);
    let v = fadd263(fmul263(t, u), 10.0);
    fmul263(t3, v)
}
fn wrap263(x: f64) -> f64 {
    const HALF_ROUND_OFF: f64 = 16777216.0 - 1.0 / 536870912.0;
    if x >= -HALF_ROUND_OFF && x < HALF_ROUND_OFF {
        x
    } else {
        x - (x / 3.3554432e7 + 0.5).floor() * 3.3554432e7
    }
}

const GRAD263: [f64; 48] = [
    1.0, 1.0, 0.0, -1.0, 1.0, 0.0, 1.0, -1.0, 0.0, -1.0, -1.0, 0.0,
    1.0, 0.0, 1.0, -1.0, 0.0, 1.0, 1.0, 0.0, -1.0, -1.0, 0.0, -1.0,
    0.0, 1.0, 1.0, 0.0, -1.0, 1.0, 0.0, 1.0, -1.0, 0.0, -1.0, -1.0,
    1.0, 1.0, 0.0, 0.0, -1.0, 1.0, -1.0, 1.0, 0.0, 0.0, -1.0, -1.0,
];

#[derive(Clone, Copy)]
struct Perlin263 {
    ox: f64,
    oy: f64,
    oz: f64,
    perms: [u8; 256],
}

impl Perlin263 {
    fn new(rng: &mut LegacyRand263) -> Perlin263 {
        let ox = rng.next_double() * 256.0;
        let oy = rng.next_double() * 256.0;
        let oz = rng.next_double() * 256.0;
        let mut perms = [0u8; 256];
        let mut i = 0usize;
        while i < 256 {
            perms[i] = i as u8;
            i += 1;
        }
        let mut i = 0usize;
        while i < 256 {
            let j = rng.next_int_bound((256 - i) as i32) as usize;
            let tmp = perms[i];
            perms[i] = perms[j + i];
            perms[j + i] = tmp;
            i += 1;
        }
        Perlin263 { ox, oy, oz, perms }
    }
    #[inline(always)]
    fn grad_dot(&self, hash: i32, x: f64, y: f64, z: f64) -> f64 {
        let g = ((hash & 15) * 3) as usize;
        fadd263(
            fadd263(fmul263(GRAD263[g], x), fmul263(GRAD263[g + 1], y)),
            fmul263(GRAD263[g + 2], z),
        )
    }
    fn get(&self, px: f64, py: f64, pz: f64) -> f64 {
        let x = wrap263(px) + self.ox;
        let y = wrap263(py) + self.oy;
        let z = wrap263(pz) + self.oz;
        let ix = x.floor() as i32;
        let iy = y.floor() as i32;
        let iz = z.floor() as i32;
        let rx = f263(x - ix as f64);
        let ry = f263(y - iy as f64);
        let rz = f263(z - iz as f64);
        let rx1 = fsub263(rx, 1.0);
        let ry1 = fsub263(ry, 1.0);
        let rz1 = fsub263(rz, 1.0);
        let p = &self.perms;
        let x0 = p[(ix & 0xFF) as usize] as i32;
        let x1 = p[((ix + 1) & 0xFF) as usize] as i32;
        let xy00 = p[((x0 + iy) & 0xFF) as usize] as i32;
        let xy01 = p[((x0 + iy + 1) & 0xFF) as usize] as i32;
        let xy10 = p[((x1 + iy) & 0xFF) as usize] as i32;
        let xy11 = p[((x1 + iy + 1) & 0xFF) as usize] as i32;
        let d000 = self.grad_dot(p[((xy00 + iz) & 0xFF) as usize] as i32, rx, ry, rz);
        let d100 = self.grad_dot(p[((xy10 + iz) & 0xFF) as usize] as i32, rx1, ry, rz);
        let d010 = self.grad_dot(p[((xy01 + iz) & 0xFF) as usize] as i32, rx, ry1, rz);
        let d110 = self.grad_dot(p[((xy11 + iz) & 0xFF) as usize] as i32, rx1, ry1, rz);
        let d001 = self.grad_dot(p[((xy00 + iz + 1) & 0xFF) as usize] as i32, rx, ry, rz1);
        let d101 = self.grad_dot(p[((xy10 + iz + 1) & 0xFF) as usize] as i32, rx1, ry, rz1);
        let d011 = self.grad_dot(p[((xy01 + iz + 1) & 0xFF) as usize] as i32, rx, ry1, rz1);
        let d111 = self.grad_dot(p[((xy11 + iz + 1) & 0xFF) as usize] as i32, rx1, ry1, rz1);
        let xa = smoothstep263(rx);
        let ya = smoothstep263(ry);
        let za = smoothstep263(rz);
        flerp3_263(xa, ya, za, d000, d100, d010, d110, d001, d101, d011, d111)
    }
}

static mut GEODE_P1: Perlin263 = Perlin263 {
    ox: 0.0, oy: 0.0, oz: 0.0, perms: [0; 256],
};
static mut GEODE_P2: Perlin263 = Perlin263 {
    ox: 0.0, oy: 0.0, oz: 0.0, perms: [0; 256],
};
static mut GEODE_AMP: f64 = 0.0;
static mut GEODE_FREQ1: f64 = 0.0625;
static mut GEODE_FREQ2: f64 = 0.0625 * 1.0181268882175227;
static mut GEODE_READY: bool = false;
static mut GEODE_CRYSTALS: [Pos; 4096] = [Pos { x: 0, y: 0, z: 0 }; 4096];

fn java_str_hash(s: &str) -> i32 {
    let mut h: i32 = 0;
    for b in s.bytes() {
        h = h.wrapping_mul(31).wrapping_add(b as i32);
    }
    h
}

unsafe fn ensure_geode_noise() {
    if GEODE_READY {
        return;
    }
    let world_seed = ((W_SEED_HI as u32 as u64) << 32) | (W_SEED_LO as u32 as u64);
    let mut legacy = LegacyRand263::new(world_seed);
    let first_seed = legacy.next_long();
    let second_seed = legacy.next_long();
    let old_norm = 1.0 * 0.5 * 0.3333333333333333 / (0.1 * (1.0 + 1.0 / 1.0));
    let new_dev = 0.2702247831245211 * 1.0;
    let new_norm = (1.0 * 0.3333333333333333) / (new_dev * 2.0f64.sqrt());
    let base_amp = old_norm / new_norm;
    let dev = 0.2702247831245211 * base_amp.abs();
    let norm = (base_amp.abs() * 0.3333333333333333) / (dev * 2.0f64.sqrt());
    let amp = f263(norm * base_amp);
    let hash = java_str_hash("octave_-4");
    let s1 = (hash as i64 as u64) ^ first_seed;
    let s2 = (hash as i64 as u64) ^ second_seed;
    let mut r1 = LegacyRand263::new(s1);
    let mut r2 = LegacyRand263::new(s2);
    GEODE_P1 = Perlin263::new(&mut r1);
    GEODE_P2 = Perlin263::new(&mut r2);
    GEODE_AMP = amp;
    GEODE_READY = true;
}

#[inline(always)]
unsafe fn geode_noise_get(x: i32, y: i32, z: i32) -> f64 {
    let f1 = GEODE_FREQ1;
    let f2 = GEODE_FREQ2;
    let amp = GEODE_AMP;
    let xf = x as f64;
    let yf = y as f64;
    let zf = z as f64;
    let v1 = GEODE_P1.get(xf * f1, yf * f1, zf * f1);
    let v2 = GEODE_P2.get(xf * f2, yf * f2, zf * f2);
    let a = fadd263(0.0, fmul263(amp, v1));
    fadd263(a, fmul263(amp, v2))
}

unsafe fn geode_safe_set(p: Pos, st: i32, cannot_tag: i32) {
    if (cannot_tag < 0 || !state_tag(state_at(p.x, p.y, p.z), cannot_tag)) && st >= 0 {
        set_state(p.x, p.y, p.z, st);
    }
}

unsafe fn geode_is_source_fluid(st: i32) -> bool {
    let name = state_name(st);
    if name == NM_WATER {
        let lv = find_str("level");
        let v = state_prop_value(st, lv);
        return v < 0 || str_is(v, "0");
    }
    state_prop_value(st, NM_WATERLOGGED) == NM_TRUE
}

unsafe fn geode_can_cluster_grow(st: i32) -> bool {
    if is_air(st) {
        return true;
    }
    if state_name(st) == NM_WATER {
        let lv = find_str("level");
        let v = state_prop_value(st, lv);
        return v < 0 || str_is(v, "0");
    }
    false
}

unsafe fn eval_geode(node: i32, origin: Pos) -> bool {
    ensure_geode_noise();
    let ioff = nf(node, 1);
    let doff = nf(node, 2);
    let filling_prov = int_at(ioff, 0);
    let inner_prov = int_at(ioff, 1);
    let alt_inner_prov = int_at(ioff, 2);
    let middle_prov = int_at(ioff, 3);
    let outer_prov = int_at(ioff, 4);
    let invalid_tag = int_at(ioff, 5);
    let cannot_tag = int_at(ioff, 6);
    let invalid_threshold = int_at(ioff, 7);
    let outer_wall_p = int_at(ioff, 8);
    let dist_points_p = int_at(ioff, 9);
    let point_offset_p = int_at(ioff, 10);
    let min_gen = int_at(ioff, 11);
    let max_gen = int_at(ioff, 12);
    let names_off = int_at(ioff, 13);
    let names_len = int_at(ioff, 14);
    let filling = dbl(doff);
    let inner_layer = dbl(doff + 1);
    let middle_layer = dbl(doff + 2);
    let outer_layer = dbl(doff + 3);
    let gen_crack_chance = dbl(doff + 4);
    let base_crack = dbl(doff + 5);
    let crack_point_offset = dbl(doff + 6);
    let use_pot_chance = dbl(doff + 7);
    let use_alt_chance = dbl(doff + 8);
    let require_alt = dbl(doff + 9) != 0.0;
    let noise_mult = dbl(doff + 10);
    let num_points = eval_int(dist_points_p, &mut RNG);
    let max_incl = if node_kind(outer_wall_p) == K_INT_CONST {
        nf(outer_wall_p, 1)
    } else {
        nf(outer_wall_p, 2)
    };
    let crack_adj = num_points as f64 / max_incl as f64;
    let inner_air = 1.0 / filling.sqrt();
    let innermost_layer = 1.0 / (inner_layer + crack_adj).sqrt();
    let inner_crust = 1.0 / (middle_layer + crack_adj).sqrt();
    let outer_crust = 1.0 / (outer_layer + crack_adj).sqrt();
    let crack_size = 1.0 / (base_crack + RNG.next_double() / 2.0
        + if num_points > 3 { crack_adj } else { 0.0 }).sqrt();
    let gen_crack = RNG.next_float() < gen_crack_chance;
    let mut pts = [Pos { x: 0, y: 0, z: 0 }; 64];
    let mut poffs = [0i32; 64];
    let mut np = 0usize;
    let mut invalid_pts = 0;
    let mut i = 0;
    while i < num_points {
        let dx = eval_int(outer_wall_p, &mut RNG);
        let dy = eval_int(outer_wall_p, &mut RNG);
        let dz = eval_int(outer_wall_p, &mut RNG);
        let pos = Pos { x: origin.x + dx, y: origin.y + dy, z: origin.z + dz };
        let st = state_at(pos.x, pos.y, pos.z);
        if is_air(st) || (invalid_tag >= 0 && state_tag(st, invalid_tag)) {
            invalid_pts += 1;
            if invalid_pts > invalid_threshold {
                return false;
            }
        }
        let po = eval_int(point_offset_p, &mut RNG);
        if np < 64 {
            pts[np] = pos;
            poffs[np] = po;
            np += 1;
        }
        i += 1;
    }
    let mut cracks = [Pos { x: 0, y: 0, z: 0 }; 3];
    let mut ncr = 0usize;
    if gen_crack {
        let oi = RNG.next_int_bound(4);
        let co = num_points * 2 + 1;
        if oi == 0 {
            cracks[0] = Pos { x: origin.x + co, y: origin.y + 7, z: origin.z };
            cracks[1] = Pos { x: origin.x + co, y: origin.y + 5, z: origin.z };
            cracks[2] = Pos { x: origin.x + co, y: origin.y + 1, z: origin.z };
        } else if oi == 1 {
            cracks[0] = Pos { x: origin.x, y: origin.y + 7, z: origin.z + co };
            cracks[1] = Pos { x: origin.x, y: origin.y + 5, z: origin.z + co };
            cracks[2] = Pos { x: origin.x, y: origin.y + 1, z: origin.z + co };
        } else if oi == 2 {
            cracks[0] = Pos { x: origin.x + co, y: origin.y + 7, z: origin.z + co };
            cracks[1] = Pos { x: origin.x + co, y: origin.y + 5, z: origin.z + co };
            cracks[2] = Pos { x: origin.x + co, y: origin.y + 1, z: origin.z + co };
        } else {
            cracks[0] = Pos { x: origin.x, y: origin.y + 7, z: origin.z };
            cracks[1] = Pos { x: origin.x, y: origin.y + 5, z: origin.z };
            cracks[2] = Pos { x: origin.x, y: origin.y + 1, z: origin.z };
        }
        ncr = 3;
    }
    let mut cryst_n = 0usize;
    let min_x = origin.x + min_gen;
    let max_x = origin.x + max_gen;
    let min_y = origin.y + min_gen;
    let max_y = origin.y + max_gen;
    let min_z = origin.z + min_gen;
    let max_z = origin.z + max_gen;
    let air_state = default_block_state(find_str("air"));
    let mut z = min_z;
    while z <= max_z {
        let mut y = min_y;
        while y <= max_y {
            let mut x = min_x;
            while x <= max_x {
                let p = Pos { x, y, z };
                let noise_offset = geode_noise_get(x, y, z) * noise_mult;
                let mut dist_sum = 0.0f64;
                let mut pi = 0usize;
                while pi < np {
                    let dx = (x - pts[pi].x) as f64;
                    let dy = (y - pts[pi].y) as f64;
                    let dz = (z - pts[pi].z) as f64;
                    dist_sum += 1.0 / (dx * dx + dy * dy + dz * dz + poffs[pi] as f64).sqrt()
                        + noise_offset;
                    pi += 1;
                }
                if dist_sum < outer_crust {
                    x += 1;
                    continue;
                }
                if dist_sum >= inner_air {
                    let st = eval_state_provider(filling_prov, &mut RNG, x, y, z);
                    geode_safe_set(p, st, cannot_tag);
                    x += 1;
                    continue;
                }
                let mut crack_sum = 0.0f64;
                let mut ci = 0usize;
                while ci < ncr {
                    let dx = (x - cracks[ci].x) as f64;
                    let dy = (y - cracks[ci].y) as f64;
                    let dz = (z - cracks[ci].z) as f64;
                    crack_sum += 1.0 / (dx * dx + dy * dy + dz * dz + crack_point_offset).sqrt()
                        + noise_offset;
                    ci += 1;
                }
                if gen_crack && crack_sum >= crack_size {
                    geode_safe_set(p, air_state, cannot_tag);
                    x += 1;
                    continue;
                }
                if dist_sum >= innermost_layer {
                    let use_alt = RNG.next_float() < use_alt_chance;
                    let st = eval_state_provider(
                        if use_alt { alt_inner_prov } else { inner_prov }, &mut RNG, x, y, z);
                    geode_safe_set(p, st, cannot_tag);
                    let mut skip = false;
                    if require_alt && !use_alt {
                        skip = true;
                    }
                    if !skip && RNG.next_float() < use_pot_chance {
                        if cryst_n < 4096 {
                            GEODE_CRYSTALS[cryst_n] = p;
                            cryst_n += 1;
                        }
                    }
                    x += 1;
                    continue;
                }
                if dist_sum >= inner_crust {
                    let st = eval_state_provider(middle_prov, &mut RNG, x, y, z);
                    geode_safe_set(p, st, cannot_tag);
                    x += 1;
                    continue;
                }
                if dist_sum >= outer_crust {
                    let st = eval_state_provider(outer_prov, &mut RNG, x, y, z);
                    geode_safe_set(p, st, cannot_tag);
                }
                x += 1;
            }
            y += 1;
        }
        z += 1;
    }
    if names_len > 0 {
        let gdirs = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
        let gnames = [NM_DOWN, NM_UP, NM_NORTH, NM_SOUTH, NM_WEST, NM_EAST];
        let mut ci = 0usize;
        while ci < cryst_n {
            let cp = GEODE_CRYSTALS[ci];
            let nm_i = int_at(names_off, RNG.next_int_bound(names_len));
            let mut state = default_block_state(nm_i);
            let mut placed = false;
            let mut di = 0usize;
            while di < 6 {
                let dv = gdirs[di];
                if block_has_prop(state_block(state), NM_FACING) {
                    state = state_with_prop(state, NM_FACING, gnames[di]);
                }
                let pp = Pos { x: cp.x + dv[0], y: cp.y + dv[1], z: cp.z + dv[2] };
                let pstate = state_at(pp.x, pp.y, pp.z);
                if block_has_prop(state_block(state), NM_WATERLOGGED) {
                    state = state_with_prop(
                        state, NM_WATERLOGGED,
                        if geode_is_source_fluid(pstate) { NM_TRUE } else { NM_FALSE });
                }
                if geode_can_cluster_grow(pstate) {
                    geode_safe_set(pp, state, cannot_tag);
                    placed = true;
                    break;
                }
                di += 1;
            }
            let _ = placed;
            ci += 1;
        }
    }
    true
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
        let rows_bytes = nrows * (T_NBIOME_WORDS as usize) * 4;
        let after_rows = q + rows_bytes;
        let mut after_temps = 0usize;
        if after_rows + 4 <= p + len {
            let nt = ld_u32(after_rows) as usize;
            T_NBIOME_TEMPS = nt as i32;
            T_BIOME_TEMPS = after_rows + 4;
            T_BIOME_FROZEN = after_rows + 4 + nt * 8;
            after_temps = after_rows + 4 + nt * 9;
        } else {
            T_NBIOME_TEMPS = 0;
            T_BIOME_TEMPS = 0;
            T_BIOME_FROZEN = 0;
        }
        let _ = crate::features_tpl::ftpl_setup(after_temps, p + len);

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
        NM_PERSISTENT = find_str("persistent");
        NM_DISTANCE = find_str("distance");
        NM_BEE_NEST = find_str("bee_nest");
        NM_COCOA = find_str("cocoa");
        NM_AGE = find_str("age");
        NM_FACING = find_str("facing");
        NM_SHELF_MUSHROOM = find_str("shelf_mushroom");
        NM_COBBLESTONE = find_str("cobblestone");
        NM_MOSSY_COBBLESTONE = find_str("mossy_cobblestone");
        NM_CHEST = find_str("chest");
        NM_SPAWNER = find_str("spawner");
        NM_AXIS = find_str("axis");
        NM_X = find_str("x");
        NM_Y = find_str("y");
        NM_Z = find_str("z");
        GEODE_READY = false;
    }
    0
}

#[no_mangle]
pub extern "C" fn features26_set_seed(lo: i32, hi: i32) {
    unsafe {
        W_SEED_LO = lo;
        W_SEED_HI = hi;
        GEODE_READY = false;
    }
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
        feature_record_clear();
    }
}

/// Block-entity records pushed by the last features26_chunk call.
#[no_mangle]
pub extern "C" fn features26_record_count() -> i32 {
    unsafe { FEATURE_RECORD_N }
}

#[no_mangle]
pub extern "C" fn features26_records_ptr() -> i32 {
    unsafe { FEATURE_RECORDS.as_ptr() as i32 }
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
        feature_record_clear();
        place_with_feature(placed_idx, Pos { x: ox, y: oy, z: oz });
        0
    }
}

/// Bitmask of chunks written since the last call.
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

// ---- shared world accessors for the structure stage ---------------------
#[no_mangle]
pub extern "C" fn features26_set_origin(cx: i32, cz: i32) {
    unsafe {
        W_CX = cx;
        W_CZ = cz;
    }
}

pub(crate) unsafe fn structures_set_origin(cx: i32, cz: i32) {
    W_CX = cx;
    W_CZ = cz;
}

pub(crate) unsafe fn structures_state_at(x: i32, y: i32, z: i32) -> i32 {
    state_at(x, y, z)
}

pub(crate) unsafe fn structures_set_state(x: i32, y: i32, z: i32, state: i32) -> bool {
    set_state(x, y, z, state)
}

pub(crate) unsafe fn structures_height_at(x: i32, z: i32) -> i32 {
    height_at(x, z, 0)
}

pub(crate) unsafe fn structures_biome_id_fuzzed(x: i32, y: i32, z: i32) -> i32 {
    biome_id_at_fuzzed(x, y, z)
}

pub(crate) unsafe fn structures_is_air(state: i32) -> bool {
    is_air(state)
}

pub(crate) unsafe fn structures_is_solid(state: i32) -> bool {
    is_solid(state)
}

pub(crate) unsafe fn structures_state_name(state: i32) -> i32 {
    state_name(state)
}

pub(crate) unsafe fn structures_name_is(state: i32, s: &str) -> bool {
    str_is(state_name(state), s)
}

pub(crate) unsafe fn structures_name_ends_with(state: i32, s: &str) -> bool {
    name_ends_with(state_name(state), s)
}

// Slot mode of the chunk (cx, cz) in the 5x5 world: -1 outside, else 0/1/2.
pub(crate) unsafe fn structures_slot_mode(cx: i32, cz: i32) -> i32 {
    let ci = chunk_index(cx * 16, cz * 16);
    if ci < 0 {
        -1
    } else {
        SLOT_MODE[ci as usize] as i32
    }
}

pub(crate) unsafe fn structures_chunk_index(cx: i32, cz: i32) -> i32 {
    chunk_index(cx * 16, cz * 16)
}

pub(crate) unsafe fn structures_slot_state(mode: u8) {
    // Bridge marks a confirmed-absent chunk through features26_slot; this is
    // only a compile-time use guard for helpers in this module.
    let _ = mode;
}

pub(crate) unsafe fn structures_miss_mask() -> i32 {
    MISS_MASK
}

// ---- helpers shared with the gap feature module --------------------------
pub(crate) unsafe fn rng_int_bound(bound: i32) -> i32 { RNG.next_int_bound(bound) }
pub(crate) unsafe fn rng_float() -> f64 { RNG.next_float() }
pub(crate) unsafe fn rng_double() -> f64 { RNG.next_double() }
pub(crate) unsafe fn rng_bool() -> bool { RNG.next_bool() }
pub(crate) unsafe fn rng_next_bits(bits: u32) -> i32 { RNG.next(bits) }
pub(crate) unsafe fn world_min_y() -> i32 { W_MIN_Y }
pub(crate) unsafe fn world_height() -> i32 { W_HEIGHT }
pub(crate) unsafe fn world_sea() -> i32 { W_SEA }
pub(crate) unsafe fn cur_placed_idx() -> i32 { CUR_PLACED }
pub(crate) unsafe fn fldiv_pub(a: i32, b: i32) -> i32 { fldiv(a, b) }
pub(crate) unsafe fn state_named(s: &str) -> i32 {
    let name = if let Some(rest) = s.strip_prefix("minecraft:") { rest } else { s };
    let mut i = 0;
    while i < T_BLOCK_N {
        let nm = block_field(i, 0);
        if str_bytes(nm) == name.as_bytes() {
            return block_field(i, 3);
        }
        i += 1;
    }
    -1
}
pub(crate) unsafe fn state_named_prop(state: i32, prop: &str, val: &str) -> i32 {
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
        if str_bytes(pname) == prop.as_bytes() {
            let mut new_pos = old_pos;
            if ptype == 0 {
                new_pos = if val == "true" { 0 } else { 1 };
            } else {
                let mut p = 0;
                while p < numv {
                    let vs = ld_u32(T_PROP_VALUES + (voff + p as usize) * 4) as i32;
                    if str_bytes(vs) == val.as_bytes() {
                        new_pos = p;
                        break;
                    }
                    p += 1;
                }
            }
            return state - old_pos * stride + new_pos * stride;
        }
        i += 1;
    }
    state
}
pub(crate) unsafe fn should_freeze(x: i32, y: i32, z: i32) -> bool {
    let biome = biome_id_at_quart(fldiv(x, 4), fldiv(y, 4), fldiv(z, 4));
    if biome < 0 || biome >= T_NBIOME_TEMPS || T_BIOME_TEMPS == 0 {
        return false;
    }
    let mut temp = ld_f64(T_BIOME_TEMPS + (biome as usize) * 8);
    if ld_u8(T_BIOME_FROZEN + biome as usize) != 0 {
        let large = 0.0f64;
        let edge = simplex_get(x as f64 * 0.2, z as f64 * 0.2) as f64;
        if large + edge < 0.3 && (simplex_get(x as f64 * 0.09, z as f64 * 0.09) as f64) < 0.8 {
            temp = 0.2;
        }
    }
    temp < 0.15
}
pub(crate) unsafe fn find_str_runtime(s: &str) -> i32 {
    let mut i = 0;
    while i < NSTR {
        if str_bytes(i as i32) == s.as_bytes() {
            return i as i32;
        }
        i += 1;
    }
    -1
}
