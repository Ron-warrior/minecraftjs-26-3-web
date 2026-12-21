// structures.rs — 26.3 structure placement and terrain fit.
//
// Exact port of the JS structure pass in
// app/js/local/vanilla26/structures263.js (which is the ground truth):
// potential chunks, frequency reduction, outpost exclusion, entry/biome tag
// selection, mineshaft piece trees, simple structure boxes, fence shape
// recording and the structure start records. The world volume is shared with
// the feature stage (features.rs); the noise biome at quart coordinates comes
// from terrain.rs.
//
// The table binary (app/data/mc263-structures.bin) is compiled by
// tools/build-structure-tables.mjs from the same JS data the JS pass uses.
//
// Exports:
//   structures26_setup(ptr, len, seed_lo, seed_hi, min_y, height, sea_level)
//   structures26_reset(ctx)
//   structures26_chunk(ctx, cx, cz, deco_seed_lo, deco_seed_hi) -> rc
//       0 ok, 2 height chunk needed, 3 world chunk needed, 4 overflow/error
//   structures26_req_cx / req_cz / req_mode / req_ctx -> pending request
//   structures26_scratch_ptr -> raw terrain chunk scratch (u16[16*h*16])
//   structures26_height_fill -> scan scratch, cache requested height
//   structures26_start_index(ctx, all_idx, cx, cz)
//   structures26_start_fields(ctx, start_idx) / structures26_piece_fields
//   structures26_ser_ptr -> scratch of fields written by the two above
//   structures26_shape_count / shape_ptr / clear_shapes
//   structures26_static_end (debug memory bound)
use crate::features;
use crate::terrain;

const MAX_CTX: usize = 2;
const MAX_CACHE: usize = 4096;
const MAX_STARTS: usize = 2048;
const MAX_PIECES: usize = 4096;
const MAX_SHAPES: usize = 4096;
const MAX_ROOMBOX: usize = 512;
const MAX_HCACHE: usize = 4096;
const MAX_STR: usize = 1024;
const MAX_TAGS: usize = 64;
const MAX_TAG_MEM: usize = 5120;
const MAX_STRUCT: usize = 64;
const MAX_SETS: usize = 32;
const MAX_ENTRIES: usize = 128;
const MAX_TYPES: usize = 8;
const MAX_ORIENT: usize = 1024;
const MAX_NAMED: usize = 1024;
const MAX_HCOLS: usize = 256;
const MAX_SCRATCH: usize = 16 * 384 * 16;

// StartRec: 13 i32
const SR_ALL: usize = 0;
const SR_CX: usize = 1;
const SR_CZ: usize = 2;
const SR_BBOX: usize = 3; // 3..8
const SR_POFF: usize = 9;
const SR_PCNT: usize = 10;
const SR_NEXT: usize = 11;
const SR_DY: usize = 12;
const SR_LEN: usize = 13;

// PieceRec: 16 i32
const PC_KIND: usize = 0;
const PC_ID: usize = 1;
const PC_ORI: usize = 2;
const PC_DIR: usize = 3;
const PC_DEPTH: usize = 4;
const PC_BBOX: usize = 5; // 5..10
const PC_TYPE: usize = 11;
const PC_FLAGS: usize = 12;
const PC_SECT: usize = 13;
const PC_ROFF: usize = 14;
const PC_RCNT: usize = 15;
const PC_LEN: usize = 16;

// scalar state slots (order must match tools/build-structure-tables.mjs)
const SC_CUT_SANDSTONE: usize = 0;
const SC_SANDSTONE: usize = 1;
const SC_SAND: usize = 2;
const SC_SPRUCE_STAIRS: usize = 3;
const SC_OAK_PLANKS: usize = 4;
const SC_CHEST: usize = 5;
const SC_MOSSY_COBBLESTONE: usize = 6;
const SC_STONE_BRICKS: usize = 7;
const SC_SNOW_BLOCK: usize = 8;
const SC_OAK_FENCE: usize = 9;
const SC_OAK_LOG: usize = 10;
const SC_DARK_PRISMARINE: usize = 11;
const SC_PRISMARINE_BRICKS: usize = 12;
const SC_SEA_LANTERN: usize = 13;
const SC_COBBLESTONE: usize = 14;
const SC_OBSIDIAN: usize = 15;
const SC_CRYING_OBSIDIAN: usize = 16;
const SC_STONE: usize = 17;
const SC_DARK_OAK_LOG: usize = 18;
const SC_DARK_OAK_PLANKS: usize = 19;
const SC_DARK_OAK_FENCE: usize = 20;
const SC_CAVE_AIR: usize = 21;
const SC_COBWEB: usize = 22;
const SC_RAIL: usize = 23;
const SC_WALL_TORCH: usize = 24;
const SC_IRON_CHAIN: usize = 25;
const SC_SPAWNER: usize = 26;
const SC_RAIL_NS: usize = 27;
const SC_RAIL_EW: usize = 28;
const SC_OAK_FENCE_W: usize = 29;
const SC_OAK_FENCE_E: usize = 30;
const SC_DARK_OAK_FENCE_W: usize = 31;
const SC_DARK_OAK_FENCE_E: usize = 32;
const SC_WALL_TORCH_S: usize = 33;
const SC_WALL_TORCH_N: usize = 34;
const SC_WATER: usize = 35;
const SC_PRISMARINE: usize = 36;
const SC_GOLD_BLOCK: usize = 37;
const SC_SPONGE: usize = 38;
const SC_N: usize = 39;

// simple kinds (order must match build-structure-tables.mjs)
const K_DEFAULT: i32 = 0;
const K_DESERT: i32 = 1;
const K_SHIPWRECK: i32 = 2;
const K_BURIED: i32 = 3;
const K_JUNGLE: i32 = 4;
const K_IGLOO: i32 = 5;
const K_SWAMP: i32 = 6;
const K_MONUMENT: i32 = 7;
const K_OCEAN_RUIN: i32 = 8;
const K_RUINED_PORTAL: i32 = 9;
const K_OUTPOST: i32 = 10;
const K_VILLAGE: i32 = 11;
// structures3.js: simple kind ids in the table (KIND_IDS order)
const S3_SIMPLE_TRIAL: i32 = 12;
const S3_SIMPLE_CAMP: i32 = 13;
// structures3 piece kind ids (p.kind >= 200; handled by included helpers)
const K_TRIAL_CHAMBERS: i32 = 200;
const K_ABANDONED_CAMP: i32 = 201;
const PK_ROOM: i32 = 100;
const PK_CORRIDOR: i32 = 101;
const PK_CROSSING: i32 = 102;
const PK_STAIRS: i32 = 103;

const DIR_N: i32 = 1;
const DIR_S: i32 = 2;
const DIR_W: i32 = 3;
const DIR_E: i32 = 4;

const FL_TWO_FLOORED: i32 = 1;
const FL_RAILS: i32 = 2;
const FL_SPIDER_CORRIDOR: i32 = 4;
const FL_SPIDER_PLACED: i32 = 8;

static mut TBL_PTR: usize = 0;
static mut TBL_LEN: usize = 0;
static mut READY: bool = false;
// When set by the host, template-backed structure kinds keep their starts,
// placement and serialization but skip procedural block painting (the JS
// template pass paints the real 26.3 NBT templates instead). Default off.
static mut TEMPLATE_MODE: bool = false;
static mut SEED: u64 = 0;
static mut MIN_Y: i32 = -64;
static mut HEIGHT: i32 = 384;
static mut SEA: i32 = 63;

static mut N_STR: i32 = 0;
static mut STR_OFF: [usize; MAX_STR] = [0; MAX_STR];
static mut STR_LEN: [usize; MAX_STR] = [0; MAX_STR];

static mut SCALAR: [i32; SC_N] = [0; SC_N];

static mut N_TYPES: i32 = 0;
static mut TYPES: [i32; MAX_TYPES * 4] = [0; MAX_TYPES * 4];
static mut TYPE_PLANKS_NAME: [i32; MAX_TYPES] = [0; MAX_TYPES];
static mut TYPE_WOOD_NAME: [i32; MAX_TYPES] = [0; MAX_TYPES];
static mut TYPE_FENCE_NAME: [i32; MAX_TYPES] = [0; MAX_TYPES];

static mut N_ORIENT: i32 = 0;
static mut ORIENT_STATE: [i32; MAX_ORIENT] = [0; MAX_ORIENT];
static mut ORIENT_OUT: [u16; MAX_ORIENT * 5] = [0; MAX_ORIENT * 5];

static mut N_TAGS: i32 = 0;
static mut TAG_STR: [i32; MAX_TAGS] = [0; MAX_TAGS];
static mut TAG_OFF: [i32; MAX_TAGS] = [0; MAX_TAGS];
static mut TAG_CNT: [i32; MAX_TAGS] = [0; MAX_TAGS];
static mut TAG_MEM: [i32; MAX_TAG_MEM] = [0; MAX_TAG_MEM];

static mut N_STRUCT: i32 = 0;
static mut ST_ID_STR: [i32; MAX_STRUCT] = [0; MAX_STRUCT];
static mut ST_BARE_STR: [i32; MAX_STRUCT] = [0; MAX_STRUCT];
static mut ST_TAG: [i32; MAX_STRUCT] = [0; MAX_STRUCT];
static mut ST_TYPE: [i32; MAX_STRUCT] = [0; MAX_STRUCT];
static mut ST_KIND: [i32; MAX_STRUCT] = [0; MAX_STRUCT];

static mut N_SETS: i32 = 0;
static mut SET_REC: [[i32; 12]; MAX_SETS] = [[0; 12]; MAX_SETS];
static mut N_ENTRIES: i32 = 0;
static mut ENTRY_ALL: [i32; MAX_ENTRIES] = [0; MAX_ENTRIES];
static mut ENTRY_W: [i32; MAX_ENTRIES] = [0; MAX_ENTRIES];

// appended table section: named block states (key string -> flattened state id)
static mut N_NAMED: i32 = 0;
static mut NAMED_STR: [i32; MAX_NAMED] = [0; MAX_NAMED];
static mut NAMED_STATE: [i32; MAX_NAMED] = [0; MAX_NAMED];

static mut TAG_MINE_BLOCK: i32 = -1;
static mut STR_ROOM: i32 = -1;
static mut STR_CORRIDOR: i32 = -1;
static mut STR_CROSSING: i32 = -1;
static mut STR_STAIRS: i32 = -1;

// per-context pools
static mut CACHE_CX: [i32; MAX_CTX * MAX_CACHE] = [0; MAX_CTX * MAX_CACHE];
static mut CACHE_CZ: [i32; MAX_CTX * MAX_CACHE] = [0; MAX_CTX * MAX_CACHE];
static mut CACHE_MASK: [u64; MAX_CTX * MAX_CACHE] = [0; MAX_CTX * MAX_CACHE];
static mut CACHE_FIRST: [i32; MAX_CTX * MAX_CACHE] = [0; MAX_CTX * MAX_CACHE];
static mut CACHE_USED: [u8; MAX_CTX * MAX_CACHE] = [0; MAX_CTX * MAX_CACHE];
static mut CACHE_COUNT: [i32; MAX_CTX] = [0; MAX_CTX];

static mut STARTS: [i32; MAX_CTX * MAX_STARTS * SR_LEN] = [0; MAX_CTX * MAX_STARTS * SR_LEN];
static mut P_COUNT: [i32; MAX_CTX] = [0; MAX_CTX];
// Large structure caches live at 25.0625..26.0625 MiB (see fixedmem.rs).
const STRUCTURES_ARENA_BASE: usize = 25 * 1024 * 1024 + 64 * 1024;
const STRUCTURES_ARENA_LIMIT: usize = 1024 * 1024;
#[repr(C)]
struct StructuresArena {
    pieces: [i32; MAX_CTX * MAX_PIECES * PC_LEN],
    spider_keys: [u64; MAX_CTX * MAX_SPIDER],
    scratch: [u16; MAX_SCRATCH],
}
const _: () = assert!(core::mem::size_of::<StructuresArena>() <= STRUCTURES_ARENA_LIMIT);
static mut PIECES: crate::fixedmem::Fixed<[i32; MAX_CTX * MAX_PIECES * PC_LEN]> =
    crate::fixedmem::Fixed::new(STRUCTURES_ARENA_BASE + core::mem::offset_of!(StructuresArena, pieces));
static mut PIECE_COUNT: [i32; MAX_CTX] = [0; MAX_CTX];
static mut SHAPES: [i32; MAX_CTX * MAX_SHAPES * 3] = [0; MAX_CTX * MAX_SHAPES * 3];
static mut SHAPE_COUNT: [i32; MAX_CTX] = [0; MAX_CTX];
static mut ROOMBOX: [i32; MAX_CTX * MAX_ROOMBOX * 6] = [0; MAX_CTX * MAX_ROOMBOX * 6];
static mut BOX_COUNT: [i32; MAX_CTX] = [0; MAX_CTX];
// Corridors that already placed their spider spawner. The JS structure
// context keeps its start objects for the whole world, so a corridor is never
// dressed twice; the fixed-size cache here is reset when full, so this small
// persistent table carries that one piece-state mutation across resets.
const MAX_SPIDER: usize = 16384;
static mut SPIDER_KEYS: crate::fixedmem::Fixed<[u64; MAX_CTX * MAX_SPIDER]> =
    crate::fixedmem::Fixed::new(STRUCTURES_ARENA_BASE + core::mem::offset_of!(StructuresArena, spider_keys));
unsafe fn spider_key(all: i32, scx: i32, scz: i32, piece_i: i32) -> u64 {
    let mut k = (all as u32 as u64).wrapping_shl(48)
        ^ ((scx as u32 as u64).wrapping_shl(32))
        ^ ((scz as u32 as u64).wrapping_shl(16))
        ^ (piece_i as u32 as u64);
    k = k.wrapping_mul(0x9e3779b97f4a7c15);
    k ^= k >> 29;
    if k == 0 { k = 1; }
    k
}
unsafe fn spider_has(ctx: i32, k: u64) -> bool {
    let base = (ctx as usize) * MAX_SPIDER;
    let mut slot = (k as usize) & (MAX_SPIDER - 1);
    let mut n = 0;
    while n < MAX_SPIDER {
        let v = SPIDER_KEYS[base + slot];
        if v == 0 { return false; }
        if v == k { return true; }
        slot = (slot + 1) & (MAX_SPIDER - 1);
        n += 1;
    }
    false
}
unsafe fn spider_add(ctx: i32, k: u64) {
    let base = (ctx as usize) * MAX_SPIDER;
    let mut slot = (k as usize) & (MAX_SPIDER - 1);
    let mut n = 0;
    while n < MAX_SPIDER {
        let v = SPIDER_KEYS[base + slot];
        if v == 0 || v == k { SPIDER_KEYS[base + slot] = k; return; }
        slot = (slot + 1) & (MAX_SPIDER - 1);
        n += 1;
    }
}

static mut HC_CX: [i32; MAX_CTX * MAX_HCACHE] = [0; MAX_CTX * MAX_HCACHE];
static mut HC_CZ: [i32; MAX_CTX * MAX_HCACHE] = [0; MAX_CTX * MAX_HCACHE];
static mut HC_MODE: [i32; MAX_CTX * MAX_HCACHE] = [0; MAX_CTX * MAX_HCACHE];
static mut HC_VAL: [i32; MAX_CTX * MAX_HCACHE] = [0; MAX_CTX * MAX_HCACHE];
static mut HC_USED: [u8; MAX_CTX * MAX_HCACHE] = [0; MAX_CTX * MAX_HCACHE];
static mut HC_COUNT: [i32; MAX_CTX] = [0; MAX_CTX];

// full 16x16 column heightmaps for the last few chunks supplied by the host
// (structures3 / camp beard + start height queries).
static mut HCOL_CX: [i32; MAX_HCOLS] = [0; MAX_HCOLS];
static mut HCOL_CZ: [i32; MAX_HCOLS] = [0; MAX_HCOLS];
static mut HCOL_MODE: [i32; MAX_HCOLS] = [0; MAX_HCOLS];
static mut HCOL_USED: [u8; MAX_HCOLS] = [0; MAX_HCOLS];
static mut HCOL_VAL: [[i32; 256]; MAX_HCOLS] = [[0; 256]; MAX_HCOLS];
static mut HCOL_NEXT: usize = 0;

static mut SCRATCH: crate::fixedmem::Fixed<[u16; MAX_SCRATCH]> =
    crate::fixedmem::Fixed::new(STRUCTURES_ARENA_BASE + core::mem::offset_of!(StructuresArena, scratch));
static mut SER: [i32; 32] = [0; 32];

static mut REQ_CX: i32 = 0;
static mut REQ_CZ: i32 = 0;
static mut REQ_MODE: i32 = 0;
static mut REQ_CTX: i32 = 0;
static mut S3_CUR_OFF: i32 = -1;
static mut S3_CUR_CNT: i32 = 0;
static mut FAIL: bool = false;
static mut H_MISS: bool = false;

#[inline(always)]
unsafe fn rd_i32(p: usize) -> i32 {
    (*(p as *const i32)).to_le()
}
#[inline(always)]
unsafe fn rd_u32(p: usize) -> u32 {
    (*(p as *const u32)).to_le()
}
#[inline(always)]
unsafe fn rd_u16(p: usize) -> u16 {
    (*(p as *const u16)).to_le()
}
unsafe fn str_eq(i: i32, s: &str) -> bool {
    if i < 0 || i >= N_STR {
        return false;
    }
    let k = i as usize;
    let off = TBL_PTR + STR_OFF[k];
    let len = STR_LEN[k];
    if len != s.len() {
        return false;
    }
    let mut j = 0;
    while j < len {
        if *(off as *const u8).add(j) != s.as_bytes()[j] {
            return false;
        }
        j += 1;
    }
    true
}
unsafe fn find_str_local(s: &str) -> i32 {
    let mut i = 0;
    while i < N_STR {
        if str_eq(i, s) {
            return i;
        }
        i += 1;
    }
    -1
}
// structures3 helpers used by the included trial/camp modules.
unsafe fn s3_state(key: &str) -> i32 {
    let mut i = 0;
    while i < N_NAMED {
        if str_eq(NAMED_STR[i as usize], key) {
            return NAMED_STATE[i as usize];
        }
        i += 1;
    }
    FAIL = true;
    0
}
unsafe fn s3_str(name: &str) -> i32 {
    let i = find_str_local(name);
    if i < 0 {
        FAIL = true;
        return 0;
    }
    i
}
#[inline(always)]
fn hcol_hash(cx: i32, cz: i32, mode: i32) -> usize {
    let h = (cx as u32).wrapping_mul(0x9E3779B1)
        ^ (cz as u32).wrapping_mul(0x85EBCA77)
        ^ (mode as u32).wrapping_mul(0xC2B2AE35);
    (h ^ (h >> 15)) as usize
}
unsafe fn hcol_get(cx: i32, cz: i32, mode: i32) -> i32 {
    let mut i = 0;
    while i < MAX_HCOLS {
        if HCOL_USED[i] != 0 && HCOL_CX[i] == cx && HCOL_CZ[i] == cz && HCOL_MODE[i] == mode {
            return i as i32;
        }
        i += 1;
    }
    -1
}
unsafe fn hcol_put(cx: i32, cz: i32, mode: i32, cols: &[i32; 256]) {
    let mut slot = hcol_get(cx, cz, mode);
    if slot < 0 {
        let mut i = 0;
        while i < MAX_HCOLS {
            if HCOL_USED[i] == 0 { slot = i as i32; break; }
            i += 1;
        }
        if slot < 0 {
            slot = HCOL_NEXT as i32;
            HCOL_NEXT = (HCOL_NEXT + 1) % MAX_HCOLS;
        }
    }
    let s = slot as usize;
    HCOL_USED[s] = 1;
    HCOL_CX[s] = cx;
    HCOL_CZ[s] = cz;
    HCOL_MODE[s] = mode;
    let mut i = 0;
    while i < 256 {
        HCOL_VAL[s][i] = cols[i];
        i += 1;
    }
    let _ = hcol_hash(0, 0, 0);
}
// Height (top non-air y + 1, skipping water for mode 1) at any column.
// Returns i32::MIN and sets H_MISS when the host must supply chunk (x>>4,z>>4).
unsafe fn s3_height_at(ctx: i32, x: i32, z: i32, mode: i32) -> i32 {
    let cx = x >> 4;
    let cz = z >> 4;
    let slot = hcol_get(cx, cz, mode);
    if slot >= 0 {
        let col = (((z & 15) << 4) | (x & 15)) as usize;
        return HCOL_VAL[slot as usize][col];
    }
    REQ_CX = cx;
    REQ_CZ = cz;
    REQ_MODE = mode;
    REQ_CTX = ctx;
    H_MISS = true;
    i32::MIN
}

// ---------------------------------------------------------------------------
// java.util.Random (LCG) as the JS structure pass uses it
// ---------------------------------------------------------------------------
#[derive(Clone, Copy)]
struct JR {
    s: u64,
}
impl JR {
    fn new() -> JR {
        JR { s: 0 }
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
        if bound <= 0 {
            return 0;
        }
        if bound & -bound == bound {
            let log2 = 31 - (bound as u32).leading_zeros();
            return ((self.next(31) as u32) >> (31 - log2)) as i32;
        }
        // JS: the rejection sum never overflows, so the first draw is accepted.
        let bits = self.next(31);
        bits % bound
    }
    #[inline(always)]
    fn next_float(&mut self) -> f64 {
        (self.next(24) as f64) / 16777216.0
    }
    #[inline(always)]
    fn next_bool(&mut self) -> bool {
        self.next(1) != 0
    }
    #[inline(always)]
    fn next_long(&mut self) -> u64 {
        // Java: ((long)next(32) << 32) + next(32); the low word is sign-extended.
        let a = self.next(32) as i64;
        let b = self.next(32) as i64;
        ((a << 32) + b) as u64
    }
    #[inline(always)]
    fn next_double(&mut self) -> f64 {
        let hi = self.next(26) as f64;
        let lo = self.next(27) as f64;
        (hi * 134217728.0 + lo) / 9007199254740992.0
    }
    fn set_large_feature_seed(&mut self, seed: u64, cx: i32, cz: i32) {
        self.set_seed(seed);
        let a = self.next_long();
        let b = self.next_long();
        let v = (cx as i64 as u64).wrapping_mul(a)
            ^ (cz as i64 as u64).wrapping_mul(b)
            ^ seed;
        self.set_seed(v);
    }
}

// Xoroshiro128++ (WorldgenRandom263) as the JS decoration pass uses it for
// structure post-processing: splitmix/upgrade seeding plus the star-star step.
#[derive(Clone, Copy)]
struct XR {
    s0: u64,
    s1: u64,
    rl: u32,
    rh: u32,
}
#[inline(always)]
fn mix_stafford13(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
    z ^ (z >> 31)
}
impl XR {
    fn new() -> XR {
        XR { s0: 0, s1: 0, rl: 0, rh: 0 }
    }
    fn set_seed(&mut self, seed: u64) {
        let low = seed ^ 0x6A09E667F3BCC909;
        let high = low.wrapping_add(0x9E3779B97F4A7C15);
        self.s0 = mix_stafford13(low);
        self.s1 = mix_stafford13(high);
        self.rl = 0;
        self.rh = 0;
    }
    #[inline(always)]
    fn step(&mut self) {
        let s0 = self.s0;
        let s1 = self.s1;
        let sum = s0.wrapping_add(s1);
        let r = sum.rotate_left(17).wrapping_add(s0);
        let ns = s1 ^ s0;
        let sh = ns << 21;
        let rot = s0.rotate_left(49);
        self.s0 = rot ^ ns ^ sh;
        self.s1 = ns.rotate_left(28);
        self.rl = r as u32;
        self.rh = (r >> 32) as u32;
    }
    #[inline(always)]
    fn next(&mut self, bits: u32) -> i32 {
        self.step();
        if bits == 32 {
            self.rh as i32
        } else if bits < 32 {
            (self.rh >> (32 - bits)) as i32
        } else {
            let v = ((self.rh as u64) << 32) | self.rl as u64;
            (v >> (64 - bits)) as u32 as i32
        }
    }
    #[inline(always)]
    fn next_int(&mut self, bound: i32) -> i32 {
        if bound <= 0 {
            return 0;
        }
        if bound & -bound == bound {
            let log2 = 31 - (bound as u32).leading_zeros();
            return (self.next(31) as u32 >> (31 - log2)) as i32;
        }
        let bits = self.next(31);
        bits % bound
    }
    #[inline(always)]
    fn next_float(&mut self) -> f64 {
        (self.next(24) as f64) / 16777216.0
    }
    #[inline(always)]
    fn next_bool(&mut self) -> bool {
        self.next(1) != 0
    }
    #[inline(always)]
    fn next_long(&mut self) -> u64 {
        let upper = self.next(32) as i64;
        let lower = self.next(32) as i64;
        (((upper << 32) + lower) as u64)
    }
    #[inline(always)]
    fn next_double(&mut self) -> f64 {
        let hi = self.next(26) as f64;
        let lo = self.next(27) as f64;
        (hi * 134217728.0 + lo) / 9007199254740992.0
    }
}

#[inline(always)]
fn fldiv(a: i32, b: i32) -> i32 {
    a.div_euclid(b)
}

// ---------------------------------------------------------------------------
// bounding box / piece
// ---------------------------------------------------------------------------
#[derive(Clone, Copy)]
struct BBox {
    x0: i32,
    y0: i32,
    z0: i32,
    x1: i32,
    y1: i32,
    z1: i32,
}
impl BBox {
    fn new(a: i32, b: i32, c: i32, d: i32, e: i32, f: i32) -> BBox {
        BBox {
            x0: if a < d { a } else { d },
            y0: if b < e { b } else { e },
            z0: if c < f { c } else { f },
            x1: if a > d { a } else { d },
            y1: if b > e { b } else { e },
            z1: if c > f { c } else { f },
        }
    }
    fn intersects(&self, o: &BBox) -> bool {
        self.x1 >= o.x0 && self.x0 <= o.x1
            && self.z1 >= o.z0 && self.z0 <= o.z1
            && self.y1 >= o.y0 && self.y0 <= o.y1
    }
    fn inside(&self, x: i32, y: i32, z: i32) -> bool {
        x >= self.x0 && x <= self.x1 && z >= self.z0 && z <= self.z1
            && y >= self.y0 && y <= self.y1
    }
    fn xspan(&self) -> i32 { self.x1 - self.x0 + 1 }
    fn yspan(&self) -> i32 { self.y1 - self.y0 + 1 }
    fn zspan(&self) -> i32 { self.z1 - self.z0 + 1 }
    fn move_by(&mut self, dx: i32, dy: i32, dz: i32) {
        self.x0 += dx; self.x1 += dx;
        self.y0 += dy; self.y1 += dy;
        self.z0 += dz; self.z1 += dz;
    }
    fn center_y(&self) -> i32 {
        self.y0 + (self.y1 - self.y0 + 1) / 2
    }
}

#[derive(Clone, Copy)]
struct Piece {
    kind: i32,
    id: i32,
    ori: i32,
    dir: i32,
    depth: i32,
    bb: BBox,
    ty: i32,
    flags: i32,
    sections: i32,
    roff: i32,
    rcnt: i32,
}

unsafe fn piece_load(ctx: i32, idx: i32) -> Piece {
    let base = ((ctx as usize) * MAX_PIECES + idx as usize) * PC_LEN;
    Piece {
        kind: PIECES[base + PC_KIND],
        id: PIECES[base + PC_ID],
        ori: PIECES[base + PC_ORI],
        dir: PIECES[base + PC_DIR],
        depth: PIECES[base + PC_DEPTH],
        bb: BBox::new(
            PIECES[base + PC_BBOX], PIECES[base + PC_BBOX + 1], PIECES[base + PC_BBOX + 2],
            PIECES[base + PC_BBOX + 3], PIECES[base + PC_BBOX + 4], PIECES[base + PC_BBOX + 5],
        ),
        ty: PIECES[base + PC_TYPE],
        flags: PIECES[base + PC_FLAGS],
        sections: PIECES[base + PC_SECT],
        roff: PIECES[base + PC_ROFF],
        rcnt: PIECES[base + PC_RCNT],
    }
}
unsafe fn piece_store(ctx: i32, idx: i32, p: &Piece) {
    let base = ((ctx as usize) * MAX_PIECES + idx as usize) * PC_LEN;
    PIECES[base + PC_KIND] = p.kind;
    PIECES[base + PC_ID] = p.id;
    PIECES[base + PC_ORI] = p.ori;
    PIECES[base + PC_DIR] = p.dir;
    PIECES[base + PC_DEPTH] = p.depth;
    PIECES[base + PC_BBOX] = p.bb.x0;
    PIECES[base + PC_BBOX + 1] = p.bb.y0;
    PIECES[base + PC_BBOX + 2] = p.bb.z0;
    PIECES[base + PC_BBOX + 3] = p.bb.x1;
    PIECES[base + PC_BBOX + 4] = p.bb.y1;
    PIECES[base + PC_BBOX + 5] = p.bb.z1;
    PIECES[base + PC_TYPE] = p.ty;
    PIECES[base + PC_FLAGS] = p.flags;
    PIECES[base + PC_SECT] = p.sections;
    PIECES[base + PC_ROFF] = p.roff;
    PIECES[base + PC_RCNT] = p.rcnt;
}
unsafe fn piece_add(ctx: i32, p: &Piece) -> i32 {
    let n = PIECE_COUNT[ctx as usize];
    if n >= MAX_PIECES as i32 {
        FAIL = true;
        return -1;
    }
    piece_store(ctx, n, p);
    PIECE_COUNT[ctx as usize] = n + 1;
    n
}
unsafe fn roombox_get(ctx: i32, idx: i32) -> BBox {
    let base = ((ctx as usize) * MAX_ROOMBOX + idx as usize) * 6;
    BBox::new(
        ROOMBOX[base], ROOMBOX[base + 1], ROOMBOX[base + 2],
        ROOMBOX[base + 3], ROOMBOX[base + 4], ROOMBOX[base + 5],
    )
}
unsafe fn roomebox_add(ctx: i32, b: &BBox) -> i32 {
    let n = BOX_COUNT[ctx as usize];
    if n >= MAX_ROOMBOX as i32 {
        FAIL = true;
        return -1;
    }
    let base = ((ctx as usize) * MAX_ROOMBOX + n as usize) * 6;
    ROOMBOX[base] = b.x0;
    ROOMBOX[base + 1] = b.y0;
    ROOMBOX[base + 2] = b.z0;
    ROOMBOX[base + 3] = b.x1;
    ROOMBOX[base + 4] = b.y1;
    ROOMBOX[base + 5] = b.z1;
    BOX_COUNT[ctx as usize] = n + 1;
    n
}

// ---------------------------------------------------------------------------
// strings / tags / orientation
// ---------------------------------------------------------------------------
unsafe fn orient_state(state: i32, ori: i32) -> i32 {
    if ori <= 0 {
        return state;
    }
    let mut i = 0;
    while i < N_ORIENT {
        if ORIENT_STATE[i as usize] == state {
            return ORIENT_OUT[(i * 5 + ori) as usize] as i32;
        }
        i += 1;
    }
    state
}
unsafe fn biome_has_tag(biome: i32, tag: i32) -> bool {
    if biome < 0 || tag < 0 || tag >= N_TAGS {
        return false;
    }
    let off = TAG_OFF[tag as usize];
    let n = TAG_CNT[tag as usize];
    let mut i = 0;
    while i < n {
        if TAG_MEM[(off + i) as usize] == biome {
            return true;
        }
        i += 1;
    }
    false
}
unsafe fn norm_tag(tag: i32) -> i32 {
    tag
}

// ---------------------------------------------------------------------------
// caching / height / world helpers
// ---------------------------------------------------------------------------
#[inline(always)]
fn cache_hash(cx: i32, cz: i32) -> usize {
    let h = (cx as u32).wrapping_mul(0x9E3779B1) ^ (cz as u32).wrapping_mul(0x85EBCA77);
    (h ^ (h >> 16)) as usize
}
unsafe fn cache_find(ctx: i32, cx: i32, cz: i32) -> i32 {
    let base = (ctx as usize) * MAX_CACHE;
    let start = cache_hash(cx, cz) & (MAX_CACHE - 1);
    let mut i = 0;
    while i < MAX_CACHE {
        let slot = (start + i) & (MAX_CACHE - 1);
        if CACHE_USED[base + slot] == 0 {
            return -1;
        }
        if CACHE_CX[base + slot] == cx && CACHE_CZ[base + slot] == cz {
            return slot as i32;
        }
        i += 1;
    }
    -1
}
unsafe fn cache_insert(ctx: i32, cx: i32, cz: i32, mask: u64, first: i32) -> i32 {
    let base = (ctx as usize) * MAX_CACHE;
    let start = cache_hash(cx, cz) & (MAX_CACHE - 1);
    let mut i = 0;
    while i < MAX_CACHE {
        let slot = (start + i) & (MAX_CACHE - 1);
        if CACHE_USED[base + slot] == 0 {
            CACHE_USED[base + slot] = 1;
            CACHE_CX[base + slot] = cx;
            CACHE_CZ[base + slot] = cz;
            CACHE_MASK[base + slot] = mask;
            CACHE_FIRST[base + slot] = first;
            CACHE_COUNT[ctx as usize] += 1;
            return slot as i32;
        }
        i += 1;
    }
    FAIL = true;
    -1
}
unsafe fn start_load_field(ctx: i32, idx: i32, f: usize) -> i32 {
    STARTS[((ctx as usize) * MAX_STARTS + idx as usize) * SR_LEN + f]
}
unsafe fn start_set_field(ctx: i32, idx: i32, f: usize, v: i32) {
    STARTS[((ctx as usize) * MAX_STARTS + idx as usize) * SR_LEN + f] = v;
}
unsafe fn start_new(ctx: i32, all: i32, cx: i32, cz: i32, bb: &BBox, poff: i32, pcnt: i32, dy: i32) -> i32 {
    let n = P_COUNT[ctx as usize];
    if n >= MAX_STARTS as i32 {
        FAIL = true;
        return -1;
    }
    start_set_field(ctx, n, SR_ALL, all);
    start_set_field(ctx, n, SR_CX, cx);
    start_set_field(ctx, n, SR_CZ, cz);
    start_set_field(ctx, n, SR_BBOX, bb.x0);
    start_set_field(ctx, n, SR_BBOX + 1, bb.y0);
    start_set_field(ctx, n, SR_BBOX + 2, bb.z0);
    start_set_field(ctx, n, SR_BBOX + 3, bb.x1);
    start_set_field(ctx, n, SR_BBOX + 4, bb.y1);
    start_set_field(ctx, n, SR_BBOX + 5, bb.z1);
    start_set_field(ctx, n, SR_POFF, poff);
    start_set_field(ctx, n, SR_PCNT, pcnt);
    start_set_field(ctx, n, SR_NEXT, -1);
    start_set_field(ctx, n, SR_DY, dy);
    P_COUNT[ctx as usize] = n + 1;
    n
}

// height cache: hash table with linear probing, cleared when full
#[inline(always)]
fn hc_hash(cx: i32, cz: i32, mode: i32) -> usize {
    let h = (cx as u32).wrapping_mul(0x9E3779B1)
        ^ (cz as u32).wrapping_mul(0x85EBCA77)
        ^ (mode as u32).wrapping_mul(0xC2B2AE35);
    (h ^ (h >> 15)) as usize
}
unsafe fn height_cache_get(ctx: i32, cx: i32, cz: i32, mode: i32) -> i32 {
    let base = (ctx as usize) * MAX_HCACHE;
    if HC_COUNT[ctx as usize] >= (MAX_HCACHE as i32) * 3 / 4 {
        let mut i = 0;
        while i < MAX_HCACHE {
            HC_USED[base + i] = 0;
            i += 1;
        }
        HC_COUNT[ctx as usize] = 0;
    }
    if HC_COUNT[ctx as usize] == 0 {
        return i32::MIN;
    }
    let start = hc_hash(cx, cz, mode) & (MAX_HCACHE - 1);
    let mut i = 0;
    while i < MAX_HCACHE {
        let slot = (start + i) & (MAX_HCACHE - 1);
        if HC_USED[base + slot] == 0 {
            return i32::MIN;
        }
        if HC_CX[base + slot] == cx && HC_CZ[base + slot] == cz && HC_MODE[base + slot] == mode {
            return HC_VAL[base + slot];
        }
        i += 1;
    }
    i32::MIN
}
unsafe fn height_cache_put(ctx: i32, cx: i32, cz: i32, mode: i32, val: i32) {
    let base = (ctx as usize) * MAX_HCACHE;
    if HC_COUNT[ctx as usize] >= (MAX_HCACHE as i32) * 3 / 4 {
        let mut i = 0;
        while i < MAX_HCACHE {
            HC_USED[base + i] = 0;
            i += 1;
        }
        HC_COUNT[ctx as usize] = 0;
    }
    let start = hc_hash(cx, cz, mode) & (MAX_HCACHE - 1);
    let mut i = 0;
    while i < MAX_HCACHE {
        let slot = (start + i) & (MAX_HCACHE - 1);
        if HC_USED[base + slot] == 0 || (HC_CX[base + slot] == cx && HC_CZ[base + slot] == cz && HC_MODE[base + slot] == mode) {
            HC_USED[base + slot] = 1;
            HC_CX[base + slot] = cx;
            HC_CZ[base + slot] = cz;
            HC_MODE[base + slot] = mode;
            HC_VAL[base + slot] = val;
            HC_COUNT[ctx as usize] += 1;
            return;
        }
        i += 1;
    }
}

// Returns height or i32::MIN when the raw chunk must be supplied.
unsafe fn height_get(ctx: i32, cx: i32, cz: i32, mode: i32) -> i32 {
    let h = height_cache_get(ctx, cx, cz, mode);
    if h != i32::MIN {
        return h;
    }
    REQ_CX = cx;
    REQ_CZ = cz;
    REQ_MODE = mode;
    REQ_CTX = ctx;
    H_MISS = true;
    i32::MIN
}

unsafe fn name_is(state: i32, s: &str) -> bool {
    features::structures_name_is(state, s)
}
unsafe fn state_is_liquid(state: i32) -> bool {
    name_is(state, "water") || name_is(state, "lava") || name_is(state, "bubble_column")
}
unsafe fn state_is_replaceable(state: i32) -> bool {
    features::structures_is_air(state)
        || state_is_liquid(state)
        || name_is(state, "glow_lichen")
        || name_is(state, "seagrass")
        || name_is(state, "tall_seagrass")
}
unsafe fn state_is_falling(state: i32) -> bool {
    name_is(state, "sand") || name_is(state, "red_sand") || name_is(state, "gravel")
        || name_is(state, "suspicious_sand") || name_is(state, "suspicious_gravel")
}

// ---------------------------------------------------------------------------
// piece geometry / placement
// ---------------------------------------------------------------------------
unsafe fn get_world_x(p: &Piece, x: i32, z: i32) -> i32 {
    match p.ori {
        DIR_N | DIR_S => p.bb.x0 + x,
        DIR_W => p.bb.x1 - z,
        DIR_E => p.bb.x0 + z,
        _ => x,
    }
}
unsafe fn get_world_y(p: &Piece, y: i32) -> i32 {
    if p.ori == 0 { y } else { y + p.bb.y0 }
}
unsafe fn get_world_z(p: &Piece, x: i32, z: i32) -> i32 {
    match p.ori {
        DIR_N => p.bb.z1 - z,
        DIR_S => p.bb.z0 + z,
        DIR_W | DIR_E => p.bb.z0 + x,
        _ => z,
    }
}
unsafe fn note_shape(ctx: i32, state: i32, x: i32, y: i32, z: i32) {
    if !(features::structures_name_ends_with(state, "_fence") || name_is(state, "iron_bars")) {
        return;
    }
    let n = SHAPE_COUNT[ctx as usize];
    let base = (ctx as usize) * MAX_SHAPES;
    let mut i = 0;
    while i < n {
        let q = (base + i as usize) * 3;
        if SHAPES[q] == x && SHAPES[q + 1] == y && SHAPES[q + 2] == z {
            return;
        }
        i += 1;
    }
    if n >= MAX_SHAPES as i32 {
        FAIL = true;
        return;
    }
    let q = (base + n as usize) * 3;
    SHAPES[q] = x;
    SHAPES[q + 1] = y;
    SHAPES[q + 2] = z;
    SHAPE_COUNT[ctx as usize] = n + 1;
}
unsafe fn can_be_replaced(ctx: i32, p: &Piece, x: i32, y: i32, z: i32, clip: &BBox) -> bool {
    if p.ty < 0 {
        return true;
    }
    let st = get_block(ctx, p, x, y, z, clip);
    let name = features::structures_state_name(st);
    let base = p.ty as usize * 4;
    let wood = TYPES[base + 1];
    let planks = TYPES[base + 2];
    let fence = TYPES[base + 3];
    name != features::structures_state_name(planks)
        && name != features::structures_state_name(wood)
        && name != features::structures_state_name(fence)
        && !name_is(st, "iron_chain")
}
#[inline(always)]
unsafe fn type_wood(t: i32) -> i32 { TYPES[t as usize * 4 + 1] }
#[inline(always)]
unsafe fn type_planks(t: i32) -> i32 { TYPES[t as usize * 4 + 2] }
#[inline(always)]
unsafe fn type_fence(t: i32) -> i32 { TYPES[t as usize * 4 + 3] }
unsafe fn place_block(ctx: i32, p: &Piece, state: i32, x: i32, y: i32, z: i32, clip: &BBox) {
    let wx = get_world_x(p, x, z);
    let wy = get_world_y(p, y);
    let wz = get_world_z(p, x, z);
    if !clip.inside(wx, wy, wz) {
        return;
    }
    if !can_be_replaced(ctx, p, x, y, z, clip) {
        return;
    }
    let oriented = orient_state(state, p.ori);
    features::structures_set_state(wx, wy, wz, oriented);
    note_shape(ctx, oriented, wx, wy, wz);
}
unsafe fn get_block(ctx: i32, p: &Piece, x: i32, y: i32, z: i32, clip: &BBox) -> i32 {
    let wx = get_world_x(p, x, z);
    let wy = get_world_y(p, y);
    let wz = get_world_z(p, x, z);
    if !clip.inside(wx, wy, wz) {
        return 0;
    }
    features::structures_state_at(wx, wy, wz)
}
unsafe fn is_interior(ctx: i32, p: &Piece, x: i32, y: i32, z: i32, clip: &BBox) -> bool {
    let wx = get_world_x(p, x, z);
    let wy = get_world_y(p, y + 1);
    let wz = get_world_z(p, x, z);
    if !clip.inside(wx, wy, wz) {
        return false;
    }
    wy < features::structures_height_at(wx, wz)
}
unsafe fn generate_box(ctx: i32, p: &Piece, clip: &BBox, x0: i32, y0: i32, z0: i32, x1: i32, y1: i32, z1: i32, edge: i32, fill: i32, skip_air: bool) {
    let mut y = y0;
    while y <= y1 {
        let mut x = x0;
        while x <= x1 {
            let mut z = z0;
            while z <= z1 {
                if !(skip_air && features::structures_is_air(get_block(ctx, p, x, y, z, clip))) {
                    if y == y0 || y == y1 || x == x0 || x == x1 || z == z0 || z == z1 {
                        place_block(ctx, p, edge, x, y, z, clip);
                    } else {
                        place_block(ctx, p, fill, x, y, z, clip);
                    }
                }
                z += 1;
            }
            x += 1;
        }
        y += 1;
    }
}

// Post-processing random: the main decoration path passes WorldgenRandom263
// (Xoroshiro128++, XR); the provisional fast path passes StructureRandom
// (LegacyRandomSource / Java LCG, JR). Both are ground truth in the generator,
// so the Rust pass uses the same RNG for the same context.
trait PostRng {
    fn p_set_seed(&mut self, seed: u64);
    fn p_next_int(&mut self, bound: i32) -> i32;
    fn p_next_float(&mut self) -> f64;
    fn p_next_bool(&mut self) -> bool;
    fn p_next_long(&mut self) -> u64;
    fn p_next_double(&mut self) -> f64;
}
impl PostRng for JR {
    fn p_set_seed(&mut self, seed: u64) { self.set_seed(seed); }
    fn p_next_int(&mut self, bound: i32) -> i32 { self.next_int(bound) }
    fn p_next_float(&mut self) -> f64 { self.next_float() }
    fn p_next_bool(&mut self) -> bool { self.next_bool() }
    fn p_next_long(&mut self) -> u64 { self.next_long() }
    fn p_next_double(&mut self) -> f64 { self.next_double() }
}
impl PostRng for XR {
    fn p_set_seed(&mut self, seed: u64) { self.set_seed(seed); }
    fn p_next_int(&mut self, bound: i32) -> i32 { self.next_int(bound) }
    fn p_next_float(&mut self) -> f64 { self.next_float() }
    fn p_next_bool(&mut self) -> bool { self.next_bool() }
    fn p_next_long(&mut self) -> u64 { self.next_long() }
    fn p_next_double(&mut self) -> f64 { self.next_double() }
}

unsafe fn generate_maybe_box(ctx: i32, p: &Piece, clip: &BBox, rng: &mut dyn PostRng, probability: f64, x0: i32, y0: i32, z0: i32, x1: i32, y1: i32, z1: i32, edge: i32, fill: i32, skip_air: bool, inside_only: bool) {
    let mut y = y0;
    while y <= y1 {
        let mut x = x0;
        while x <= x1 {
            let mut z = z0;
            while z <= z1 {
                if rng.p_next_float() > probability {
                    z += 1;
                    continue;
                }
                if skip_air && features::structures_is_air(get_block(ctx, p, x, y, z, clip)) {
                    z += 1;
                    continue;
                }
                if inside_only && !is_interior(ctx, p, x, y, z, clip) {
                    z += 1;
                    continue;
                }
                if y == y0 || y == y1 || x == x0 || x == x1 || z == z0 || z == z1 {
                    place_block(ctx, p, edge, x, y, z, clip);
                } else {
                    place_block(ctx, p, fill, x, y, z, clip);
                }
                z += 1;
            }
            x += 1;
        }
        y += 1;
    }
}
unsafe fn maybe_generate_block(ctx: i32, p: &Piece, clip: &BBox, rng: &mut dyn PostRng, probability: f64, x: i32, y: i32, z: i32, state: i32) {
    if rng.p_next_float() < probability {
        place_block(ctx, p, state, x, y, z, clip);
    }
}
unsafe fn generate_upper_half_sphere(ctx: i32, p: &Piece, clip: &BBox, x0: i32, y0: i32, z0: i32, x1: i32, y1: i32, z1: i32, fill: i32, skip_air: bool) {
    let dx = (x1 - x0 + 1) as f64;
    let dy = (y1 - y0 + 1) as f64;
    let dz = (z1 - z0 + 1) as f64;
    let cx = x0 as f64 + dx / 2.0;
    let cz = z0 as f64 + dz / 2.0;
    let mut y = y0;
    while y <= y1 {
        let ny = (y - y0) as f64 / dy;
        let mut x = x0;
        while x <= x1 {
            let nx = (x as f64 - cx) / (dx * 0.5);
            let mut z = z0;
            while z <= z1 {
                if !(skip_air && features::structures_is_air(get_block(ctx, p, x, y, z, clip))) {
                    let nz = (z as f64 - cz) / (dz * 0.5);
                    if nx * nx + ny * ny + nz * nz <= 1.05 {
                        place_block(ctx, p, fill, x, y, z, clip);
                    }
                }
                z += 1;
            }
            x += 1;
        }
        y += 1;
    }
}

// ---------------------------------------------------------------------------
// simple structures
// ---------------------------------------------------------------------------
unsafe fn paint_structure(ctx: i32, p: &Piece, kind: i32, clip: &BBox) {
    let b = p.bb;
    let minx = b.x0; let miny = b.y0; let minz = b.z0;
    let maxx = b.x1; let maxy = b.y1; let maxz = b.z1;
    let cx = (minx + maxx).div_euclid(2);
    let cz = (minz + maxz).div_euclid(2);
    match kind {
        K_DESERT => {
            generate_box(ctx, p, clip, minx, miny, minz, maxx, maxy, maxz, SCALAR[SC_CUT_SANDSTONE], SCALAR[SC_SANDSTONE], false);
        }
        K_SHIPWRECK => {
            generate_box(ctx, p, clip, minx, miny, minz, maxx, maxy, maxz, SCALAR[SC_SPRUCE_STAIRS], SCALAR[SC_OAK_PLANKS], false);
        }
        K_BURIED => {
            generate_box(ctx, p, clip, minx, miny, minz, maxx, maxy, maxz, SCALAR[SC_SANDSTONE], SCALAR[SC_SAND], false);
            features::structures_set_state(cx, miny, cz, SCALAR[SC_CHEST]);
        }
        K_JUNGLE => {
            generate_box(ctx, p, clip, minx, miny, minz, maxx, maxy, maxz, SCALAR[SC_MOSSY_COBBLESTONE], SCALAR[SC_STONE_BRICKS], false);
        }
        K_IGLOO => {
            generate_box(ctx, p, clip, minx, miny, minz, maxx, maxy, maxz, SCALAR[SC_SNOW_BLOCK], SCALAR[SC_SNOW_BLOCK], false);
            generate_box(ctx, p, clip, minx, miny, minz, maxx, miny, maxz, SCALAR[SC_STONE_BRICKS], SCALAR[SC_STONE_BRICKS], false);
        }
        K_SWAMP => {
            generate_box(ctx, p, clip, minx, miny, minz, maxx, maxy, maxz, SCALAR[SC_OAK_FENCE], SCALAR[SC_OAK_PLANKS], false);
            simple_pillars(SCALAR[SC_OAK_LOG], &b);
        }
        K_MONUMENT => {
            monument_paint(ctx, p, clip);
        }
        K_OCEAN_RUIN => {
            generate_box(ctx, p, clip, minx, miny, minz, maxx, maxy, maxz, SCALAR[SC_STONE_BRICKS], SCALAR[SC_COBBLESTONE], false);
        }
        K_RUINED_PORTAL => {
            generate_box(ctx, p, clip, minx, miny, minz, maxx, maxy, maxz, SCALAR[SC_OBSIDIAN], SCALAR[SC_OBSIDIAN], false);
            features::structures_set_state(minx, miny, minz, SCALAR[SC_CRYING_OBSIDIAN]);
            features::structures_set_state(maxx, miny, minz, SCALAR[SC_CRYING_OBSIDIAN]);
            features::structures_set_state(minx, miny, maxz, SCALAR[SC_CRYING_OBSIDIAN]);
            features::structures_set_state(maxx, miny, maxz, SCALAR[SC_CRYING_OBSIDIAN]);
        }
        K_OUTPOST | K_VILLAGE => {
            generate_box(ctx, p, clip, minx, miny, minz, maxx, maxy, maxz, SCALAR[SC_COBBLESTONE], SCALAR[SC_OAK_PLANKS], false);
            simple_pillars(SCALAR[SC_OAK_LOG], &b);
        }
        _ => {
            generate_box(ctx, p, clip, minx, miny, minz, maxx, maxy, maxz, SCALAR[SC_STONE], SCALAR[SC_STONE], false);
        }
    }
}
// Item 12: procedural ocean monument. Real 26.3 footprint 58x23x58 at
// y=39..61 (OceanMonumentPieces is code-generated, no monument .nbt). Shell,
// tiered roof, entrances, flooded rooms, sponge wings, pillars and gold core
// are laid out deterministically; it is an approximation, not the vanilla
// room graph/RNG. Mirrors paintMonument263 in structures263.js.
unsafe fn monument_paint(ctx: i32, p: &Piece, clip: &BBox) {
    let x0 = p.bb.x0; let y0 = p.bb.y0; let z0 = p.bb.z0;
    let dark = SCALAR[SC_DARK_PRISMARINE];
    let brick = SCALAR[SC_PRISMARINE_BRICKS];
    let rough = SCALAR[SC_PRISMARINE];
    let lantern = SCALAR[SC_SEA_LANTERN];
    let gold = SCALAR[SC_GOLD_BLOCK];
    let sponge = SCALAR[SC_SPONGE];
    let water = SCALAR[SC_WATER];
    let mut rx = 0; let mut rz = 0;
    // base slab (y 0)
    while rx < 58 {
        rz = 0;
        while rz < 58 {
            let corner = (rx < 6 || rx > 51) && (rz < 6 || rz > 51);
            place_block(ctx, p, if corner { dark } else { brick }, x0 + rx, y0, z0 + rz, clip);
            rz += 1;
        }
        rx += 1;
    }
    // outer walls (thickness 4, y 1..20), water entrances and interior water
    let mut ry = 1;
    while ry <= 20 {
        rx = 0;
        while rx < 58 {
            rz = 0;
            while rz < 58 {
                let edge = rx < 4 || rx > 53 || rz < 4 || rz > 53;
                if !edge {
                    place_block(ctx, p, water, x0 + rx, y0 + ry, z0 + rz, clip);
                } else {
                    let ns = rz < 4 || rz > 53;
                    let opening = ((ns && rx >= 27 && rx <= 30) || (!ns && rz >= 27 && rz <= 30))
                        && ry >= 7 && ry <= 13;
                    if opening {
                        place_block(ctx, p, water, x0 + rx, y0 + ry, z0 + rz, clip);
                    } else {
                        let u = if ns { rx } else { rz };
                        let corner = (rx < 8 || rx > 49) && (rz < 8 || rz > 49);
                        let dark_band = corner || ry == 1 || ry >= 19 || (u % 10 == 4) || (u % 10 == 5);
                        let lamp = !dark_band && (u % 12 == 8) && (ry == 4 || ry == 10 || ry == 16);
                        let tex = !dark_band && !lamp && ((rx * 7 + ry * 13 + rz * 17) & 15) == 0;
                        let st = if dark_band { dark } else if lamp { lantern } else if tex { rough } else { brick };
                        place_block(ctx, p, st, x0 + rx, y0 + ry, z0 + rz, clip);
                    }
                }
                rz += 1;
            }
            rx += 1;
        }
        ry += 1;
    }
    // entrance arches (dark frames + lanterns) on four sides
    let mut k = 25;
    while k <= 32 {
        let mut y = 6;
        while y <= 14 {
            let open = k >= 27 && k <= 30 && y >= 7 && y <= 13;
            if !open {
                let mut d = 0;
                while d <= 3 {
                    place_block(ctx, p, dark, x0 + k, y0 + y, z0 + d, clip);
                    place_block(ctx, p, dark, x0 + k, y0 + y, z0 + 57 - d, clip);
                    place_block(ctx, p, dark, x0 + d, y0 + y, z0 + k, clip);
                    place_block(ctx, p, dark, x0 + 57 - d, y0 + y, z0 + k, clip);
                    d += 1;
                }
            }
            y += 1;
        }
        k += 1;
    }
    place_block(ctx, p, lantern, x0 + 26, y0 + 15, z0 + 1, clip);
    place_block(ctx, p, lantern, x0 + 31, y0 + 15, z0 + 1, clip);
    place_block(ctx, p, lantern, x0 + 26, y0 + 15, z0 + 56, clip);
    place_block(ctx, p, lantern, x0 + 31, y0 + 15, z0 + 56, clip);
    place_block(ctx, p, lantern, x0 + 1, y0 + 15, z0 + 26, clip);
    place_block(ctx, p, lantern, x0 + 1, y0 + 15, z0 + 31, clip);
    place_block(ctx, p, lantern, x0 + 56, y0 + 15, z0 + 26, clip);
    place_block(ctx, p, lantern, x0 + 56, y0 + 15, z0 + 31, clip);
    // tiered roof: y 21 full, y 22 inset 7..50
    rx = 0;
    while rx < 58 {
        rz = 0;
        while rz < 58 {
            let edge = rx < 4 || rx > 53 || rz < 4 || rz > 53;
            let lamp = !edge && rx % 8 == 5 && rz % 8 == 5;
            let tex = !edge && !lamp && ((rx * 7 + 21 * 13 + rz * 17) & 15) == 0;
            let st = if edge { dark } else if lamp { lantern } else if tex { rough } else { brick };
            place_block(ctx, p, st, x0 + rx, y0 + 21, z0 + rz, clip);
            rz += 1;
        }
        rx += 1;
    }
    rx = 7;
    while rx <= 50 {
        rz = 7;
        while rz <= 50 {
            let edge = rx == 7 || rx == 50 || rz == 7 || rz == 50;
            let lamp = (rx == 28 || rx == 29) && (rz == 28 || rz == 29);
            let st = if edge { dark } else if lamp { lantern } else { brick };
            place_block(ctx, p, st, x0 + rx, y0 + 22, z0 + rz, clip);
            rz += 1;
        }
        rx += 1;
    }
    // four corner sponge wings
    let rooms = [(14, 14), (43, 14), (14, 43), (43, 43)];
    let mut ri = 0;
    while ri < 4 {
        let (ccx, ccz) = rooms[ri];
        let mut x = ccx - 6;
        while x <= ccx + 6 {
            let mut z = ccz - 6;
            while z <= ccz + 6 {
                place_block(ctx, p, dark, x0 + x, y0 + 6, z0 + z, clip);
                place_block(ctx, p, dark, x0 + x, y0 + 15, z0 + z, clip);
                let mut y = 7;
                while y <= 14 {
                    let wall = x == ccx - 6 || x == ccx + 6 || z == ccz - 6 || z == ccz + 6;
                    if !wall {
                        place_block(ctx, p, water, x0 + x, y0 + y, z0 + z, clip);
                    } else {
                        let corner = (x == ccx - 6 || x == ccx + 6) && (z == ccz - 6 || z == ccz + 6);
                        let door_x = ccx + if ccx < 28 { 6 } else { -6 };
                        let door_z = ccz + if ccz < 28 { 6 } else { -6 };
                        let doorway = y >= 8 && y <= 11 && (
                            (x == door_x && (z == ccz - 1 || z == ccz)) ||
                            (z == door_z && (x == ccx - 1 || x == ccx)));
                        let st = if doorway { water } else if corner { dark } else { brick };
                        place_block(ctx, p, st, x0 + x, y0 + y, z0 + z, clip);
                    }
                    y += 1;
                }
                z += 1;
            }
            x += 1;
        }
        place_block(ctx, p, lantern, x0 + ccx, y0 + 15, z0 + ccz, clip);
        place_block(ctx, p, sponge, x0 + ccx, y0 + 8, z0 + ccz, clip);
        place_block(ctx, p, sponge, x0 + ccx + 1, y0 + 8, z0 + ccz, clip);
        place_block(ctx, p, sponge, x0 + ccx, y0 + 9, z0 + ccz, clip);
        ri += 1;
    }
    // central gold-core treasure room (x/z 22..35, y 10..18)
    rx = 22;
    while rx <= 35 {
        rz = 22;
        while rz <= 35 {
            place_block(ctx, p, dark, x0 + rx, y0 + 10, z0 + rz, clip);
            place_block(ctx, p, dark, x0 + rx, y0 + 18, z0 + rz, clip);
            rz += 1;
        }
        rx += 1;
    }
    ry = 11;
    while ry <= 17 {
        rx = 22;
        while rx <= 35 {
            rz = 22;
            while rz <= 35 {
                let wall = rx == 22 || rx == 35 || rz == 22 || rz == 35;
                if !wall {
                    place_block(ctx, p, water, x0 + rx, y0 + ry, z0 + rz, clip);
                } else {
                    let corner = (rx == 22 || rx == 35) && (rz == 22 || rz == 35);
                    let doorway = ry >= 13 && ry <= 15 && (
                        ((rx == 22 || rx == 35) && rz >= 27 && rz <= 30) ||
                        ((rz == 22 || rz == 35) && rx >= 27 && rx <= 30));
                    let st = if doorway { water } else if corner { dark } else { brick };
                    place_block(ctx, p, st, x0 + rx, y0 + ry, z0 + rz, clip);
                }
                rz += 1;
            }
            rx += 1;
        }
        ry += 1;
    }
    let lcs = [(22, 22), (22, 35), (35, 22), (35, 35)];
    let mut li = 0;
    while li < 4 {
        let (lx, lz) = lcs[li];
        place_block(ctx, p, lantern, x0 + lx, y0 + 18, z0 + lz, clip);
        li += 1;
    }
    let mut gy = 11;
    while gy <= 12 {
        rx = 28;
        while rx <= 29 {
            rz = 28;
            while rz <= 29 {
                place_block(ctx, p, gold, x0 + rx, y0 + gy, z0 + rz, clip);
                rz += 1;
            }
            rx += 1;
        }
        gy += 1;
    }
    place_block(ctx, p, lantern, x0 + 28, y0 + 13, z0 + 28, clip);
    place_block(ctx, p, lantern, x0 + 29, y0 + 13, z0 + 29, clip);
    // four dark prismarine pillars with lanterns
    let pillars = [(21, 12), (36, 12), (21, 45), (36, 45)];
    let mut pi = 0;
    while pi < 4 {
        let (px, pz) = pillars[pi];
        ry = 1;
        while ry <= 20 {
            let st = if ry == 9 || ry == 16 { lantern } else { dark };
            place_block(ctx, p, st, x0 + px, y0 + ry, z0 + pz, clip);
            ry += 1;
        }
        pi += 1;
    }
}

unsafe fn simple_pillars(log: i32, b: &BBox) {
    let pts = [(b.x0, b.z0), (b.x0, b.z1), (b.x1, b.z0), (b.x1, b.z1)];
    let mut i = 0;
    while i < 4 {
        let (x, z) = pts[i];
        let mut y = b.y0;
        while y <= b.y1 {
            features::structures_set_state(x, y, z, log);
            y += 1;
        }
        i += 1;
    }
}

// ---------------------------------------------------------------------------
// mineshaft pieces
// ---------------------------------------------------------------------------
unsafe fn invalid_location(ctx: i32, p: &Piece, chunk: &BBox) -> bool {
    let b = p.bb;
    let x0 = (b.x0 - 1).max(chunk.x0);
    let y0 = (b.y0 - 1).max(chunk.y0);
    let z0 = (b.z0 - 1).max(chunk.z0);
    let x1 = (b.x1 + 1).min(chunk.x1);
    let y1 = (b.y1 + 1).min(chunk.y1);
    let z1 = (b.z1 + 1).min(chunk.z1);
    let cx = (x0 + x1).div_euclid(2);
    let cy = (y0 + y1).div_euclid(2);
    let cz = (z0 + z1).div_euclid(2);
    if TAG_MINE_BLOCK >= 0 {
        let biome = features::structures_biome_id_fuzzed(cx, cy, cz);
        if biome_has_tag(biome, TAG_MINE_BLOCK) {
            return true;
        }
    }
    let mut x = x0;
    while x <= x1 {
        let mut z = z0;
        while z <= z1 {
            if state_is_liquid(features::structures_state_at(x, y0, z)) { return true; }
            if state_is_liquid(features::structures_state_at(x, y1, z)) { return true; }
            z += 1;
        }
        x += 1;
    }
    let mut x = x0;
    while x <= x1 {
        let mut y = y0;
        while y <= y1 {
            if state_is_liquid(features::structures_state_at(x, y, z0)) { return true; }
            if state_is_liquid(features::structures_state_at(x, y, z1)) { return true; }
            y += 1;
        }
        x += 1;
    }
    let mut z = z0;
    while z <= z1 {
        let mut y = y0;
        while y <= y1 {
            if state_is_liquid(features::structures_state_at(x0, y, z)) { return true; }
            if state_is_liquid(features::structures_state_at(x1, y, z)) { return true; }
            y += 1;
        }
        z += 1;
    }
    false
}
unsafe fn set_planks_block(ctx: i32, p: &Piece, chunk: &BBox, planks: i32, x: i32, y: i32, z: i32) {
    if !is_interior(ctx, p, x, y, z, chunk) {
        return;
    }
    let wx = get_world_x(p, x, z);
    let wy = get_world_y(p, y);
    let wz = get_world_z(p, x, z);
    let cur = features::structures_state_at(wx, wy, wz);
    if !features::structures_is_solid(cur) {
        features::structures_set_state(wx, wy, wz, planks);
    }
}

unsafe fn crossing_post(ctx: i32, p: &mut Piece, chunk: &BBox) {
    if invalid_location(ctx, p, chunk) {
        return;
    }
    let b = p.bb;
    let planks = type_planks(p.ty);
    let air = SCALAR[SC_CAVE_AIR];
    if p.flags & FL_TWO_FLOORED != 0 {
        generate_box(ctx, p, chunk, b.x0 + 1, b.y0, b.z0, b.x1 - 1, b.y0 + 2, b.z1, air, air, false);
        generate_box(ctx, p, chunk, b.x0, b.y0, b.z0 + 1, b.x1, b.y0 + 2, b.z1 - 1, air, air, false);
        generate_box(ctx, p, chunk, b.x0 + 1, b.y1 - 2, b.z0, b.x1 - 1, b.y1, b.z1, air, air, false);
        generate_box(ctx, p, chunk, b.x0, b.y1 - 2, b.z0 + 1, b.x1, b.y1, b.z1 - 1, air, air, false);
        generate_box(ctx, p, chunk, b.x0 + 1, b.y0 + 3, b.z0 + 1, b.x1 - 1, b.y0 + 3, b.z1 - 1, air, air, false);
    } else {
        generate_box(ctx, p, chunk, b.x0 + 1, b.y0, b.z0, b.x1 - 1, b.y1, b.z1, air, air, false);
        generate_box(ctx, p, chunk, b.x0, b.y0, b.z0 + 1, b.x1, b.y1, b.z1 - 1, air, air, false);
    }
    crossing_pillar(ctx, p, chunk, b.x0 + 1, b.y0, b.z0 + 1, b.y1);
    crossing_pillar(ctx, p, chunk, b.x0 + 1, b.y0, b.z1 - 1, b.y1);
    crossing_pillar(ctx, p, chunk, b.x1 - 1, b.y0, b.z0 + 1, b.y1);
    crossing_pillar(ctx, p, chunk, b.x1 - 1, b.y0, b.z1 - 1, b.y1);
    let y = b.y0 - 1;
    let mut x = b.x0;
    while x <= b.x1 {
        let mut z = b.z0;
        while z <= b.z1 {
            set_planks_block(ctx, p, chunk, planks, x, y, z);
            z += 1;
        }
        x += 1;
    }
}
unsafe fn crossing_pillar(ctx: i32, p: &Piece, chunk: &BBox, x: i32, y0: i32, z: i32, y1: i32) {
    if !features::structures_is_air(get_block(ctx, p, x, y1 + 1, z, chunk)) {
        generate_box(ctx, p, chunk, x, y0, z, x, y1, z, type_planks(p.ty), SCALAR[SC_CAVE_AIR], false);
    }
}

unsafe fn stairs_post(ctx: i32, p: &mut Piece, chunk: &BBox) {
    if invalid_location(ctx, p, chunk) {
        return;
    }
    let air = SCALAR[SC_CAVE_AIR];
    generate_box(ctx, p, chunk, 0, 5, 0, 2, 7, 1, air, air, false);
    generate_box(ctx, p, chunk, 0, 0, 7, 2, 2, 8, air, air, false);
    let mut i = 0;
    while i < 5 {
        let y0 = 5 - i - if i < 4 { 1 } else { 0 };
        generate_box(ctx, p, chunk, 0, y0, 2 + i, 2, 7 - i, 2 + i, air, air, false);
        i += 1;
    }
}

unsafe fn corridor_create_chest(ctx: i32, p: &Piece, chunk: &BBox, rng: &mut dyn PostRng, x: i32, y: i32, z: i32) -> bool {
    let wx = get_world_x(p, x, z);
    let wy = get_world_y(p, y);
    let wz = get_world_z(p, x, z);
    if !chunk.inside(wx, wy, wz) {
        return false;
    }
    if !features::structures_is_air(features::structures_state_at(wx, wy, wz)) {
        return false;
    }
    if features::structures_is_air(features::structures_state_at(wx, wy - 1, wz)) {
        return false;
    }
    let shape = if rng.p_next_bool() { SC_RAIL_NS } else { SC_RAIL_EW };
    let st = orient_state(SCALAR[shape], p.ori);
    features::structures_set_state(wx, wy, wz, st);
    let _ = rng.p_next_long();
    true
}

unsafe fn has_sturdy_neighbours(ctx: i32, p: &Piece, chunk: &BBox, x: i32, y: i32, z: i32, count: i32) -> bool {
    let dirs: [(i32, i32, i32); 6] = [
        (0, -1, 0), (0, 1, 0), (0, 0, -1), (0, 0, 1), (-1, 0, 0), (1, 0, 0),
    ];
    let bx = get_world_x(p, x, z);
    let by = get_world_y(p, y);
    let bz = get_world_z(p, x, z);
    let mut sturdy = 0;
    let mut i = 0;
    while i < 6 {
        let wx = bx + dirs[i].0;
        let wy = by + dirs[i].1;
        let wz = bz + dirs[i].2;
        if chunk.inside(wx, wy, wz) && features::structures_is_solid(features::structures_state_at(wx, wy, wz)) {
            sturdy += 1;
            if sturdy >= count {
                return true;
            }
        }
        i += 1;
    }
    false
}
unsafe fn maybe_place_cobweb(ctx: i32, p: &Piece, chunk: &BBox, rng: &mut dyn PostRng, prob: f64, x: i32, y: i32, z: i32) {
    if is_interior(ctx, p, x, y, z, chunk)
        && rng.p_next_float() < prob
        && has_sturdy_neighbours(ctx, p, chunk, x, y, z, 2)
    {
        place_block(ctx, p, SCALAR[SC_COBWEB], x, y, z, chunk);
    }
}
unsafe fn fill_pillar_down_or_chain_up(ctx: i32, p: &Piece, pillar: i32, x: i32, y: i32, z: i32, chunk: &BBox) {
    let wx = get_world_x(p, x, z);
    let wy = get_world_y(p, y);
    let wz = get_world_z(p, x, z);
    if !chunk.inside(wx, wy, wz) {
        return;
    }
    let world_y = wy;
    let mut distance = 1;
    let mut check_below = true;
    let mut check_above = true;
    let min_world_y = MIN_Y;
    let max_world_y = MIN_Y + HEIGHT - 1;
    while check_below || check_above {
        if check_below {
            let by = world_y - distance;
            let below = features::structures_state_at(wx, by, wz);
            let empty_below = state_is_replaceable(below) && !name_is(below, "lava");
            if !empty_below && features::structures_is_solid(below) {
                let mut py = world_y - distance + 1;
                while py < world_y {
                    features::structures_set_state(wx, py, wz, pillar);
                    py += 1;
                }
                return;
            }
            check_below = distance <= 20 && empty_below && by > min_world_y + 1;
        }
        if check_above {
            let ay = world_y + distance;
            let above = features::structures_state_at(wx, ay, wz);
            let empty_above = state_is_replaceable(above);
            if !empty_above && features::structures_is_solid(above) && !state_is_falling(above) {
                let fence = orient_state(type_fence(p.ty), p.ori);
                features::structures_set_state(wx, world_y + 1, wz, fence);
                note_shape(ctx, fence, wx, world_y + 1, wz);
                let mut py = world_y + 2;
                while py < world_y + distance {
                    features::structures_set_state(wx, py, wz, SCALAR[SC_IRON_CHAIN]);
                    py += 1;
                }
                return;
            }
            check_above = distance <= 50 && empty_above && ay < max_world_y;
        }
        distance += 1;
    }
}
unsafe fn place_double_support(ctx: i32, p: &Piece, chunk: &BBox, x: i32, y: i32, z: i32) {
    let wood = type_wood(p.ty);
    let planks_name = TYPE_PLANKS_NAME[p.ty as usize];
    if features::structures_state_name(get_block(ctx, p, x, y, z, chunk)) == planks_name {
        fill_pillar_down_or_chain_up(ctx, p, wood, x, y, z, chunk);
    }
    if features::structures_state_name(get_block(ctx, p, x + 2, y, z, chunk)) == planks_name {
        fill_pillar_down_or_chain_up(ctx, p, wood, x + 2, y, z, chunk);
    }
}
unsafe fn is_supporting_box(ctx: i32, p: &Piece, chunk: &BBox, x0: i32, x1: i32, y1: i32, z0: i32) -> bool {
    let mut x = x0;
    while x <= x1 {
        if !features::structures_is_air(get_block(ctx, p, x, y1 + 1, z0, chunk)) {
            x += 1;
            continue;
        }
        return false;
    }
    true
}
unsafe fn place_support(ctx: i32, p: &Piece, chunk: &BBox, x0: i32, y0: i32, z: i32, y1: i32, x1: i32, rng: &mut dyn PostRng) {
    if !is_supporting_box(ctx, p, chunk, x0, x1, y1, z) {
        return;
    }
    let planks = type_planks(p.ty);
    let fence_w = if p.ty == 0 { SCALAR[SC_OAK_FENCE_W] } else { SCALAR[SC_DARK_OAK_FENCE_W] };
    let fence_e = if p.ty == 0 { SCALAR[SC_OAK_FENCE_E] } else { SCALAR[SC_DARK_OAK_FENCE_E] };
    let air = SCALAR[SC_CAVE_AIR];
    generate_box(ctx, p, chunk, x0, y0, z, x0, y1 - 1, z, fence_w, air, false);
    generate_box(ctx, p, chunk, x1, y0, z, x1, y1 - 1, z, fence_e, air, false);
    if rng.p_next_int(4) == 0 {
        generate_box(ctx, p, chunk, x0, y1, z, x0, y1, z, planks, air, false);
        generate_box(ctx, p, chunk, x1, y1, z, x1, y1, z, planks, air, false);
    } else {
        generate_box(ctx, p, chunk, x0, y1, z, x1, y1, z, planks, air, false);
        maybe_generate_block(ctx, p, chunk, rng, 0.05, x0 + 1, y1, z - 1, SCALAR[SC_WALL_TORCH_S]);
        maybe_generate_block(ctx, p, chunk, rng, 0.05, x0 + 1, y1, z + 1, SCALAR[SC_WALL_TORCH_N]);
    }
}

unsafe fn corridor_post(ctx: i32, p: &mut Piece, chunk: &BBox, rng: &mut dyn PostRng, spider_key: u64) {
    if spider_has(ctx, spider_key) { p.flags |= FL_SPIDER_PLACED; }
    if invalid_location(ctx, p, chunk) {
        return;
    }
    let length = p.sections * 5 - 1;
    let planks = type_planks(p.ty);
    let air = SCALAR[SC_CAVE_AIR];
    generate_box(ctx, p, chunk, 0, 0, 0, 2, 1, length, air, air, false);
    generate_maybe_box(ctx, p, chunk, rng, 0.8, 0, 2, 0, 2, 2, length, air, air, false, false);
    if p.flags & FL_SPIDER_CORRIDOR != 0 {
        generate_maybe_box(ctx, p, chunk, rng, 0.6, 0, 0, 0, 2, 1, length, SCALAR[SC_COBWEB], air, false, true);
    }
    let mut section = 0;
    while section < p.sections {
        let z = 2 + section * 5;
        place_support(ctx, p, chunk, 0, 0, z, 2, 2, rng);
        maybe_place_cobweb(ctx, p, chunk, rng, 0.1, 0, 2, z - 1);
        maybe_place_cobweb(ctx, p, chunk, rng, 0.1, 2, 2, z - 1);
        maybe_place_cobweb(ctx, p, chunk, rng, 0.1, 0, 2, z + 1);
        maybe_place_cobweb(ctx, p, chunk, rng, 0.1, 2, 2, z + 1);
        maybe_place_cobweb(ctx, p, chunk, rng, 0.05, 0, 2, z - 2);
        maybe_place_cobweb(ctx, p, chunk, rng, 0.05, 2, 2, z - 2);
        maybe_place_cobweb(ctx, p, chunk, rng, 0.05, 0, 2, z + 2);
        maybe_place_cobweb(ctx, p, chunk, rng, 0.05, 2, 2, z + 2);
        if rng.p_next_int(100) == 0 {
            corridor_create_chest(ctx, p, chunk, rng, 2, 0, z - 1);
        }
        if rng.p_next_int(100) == 0 {
            corridor_create_chest(ctx, p, chunk, rng, 0, 0, z + 1);
        }
        if p.flags & FL_SPIDER_CORRIDOR != 0 && p.flags & FL_SPIDER_PLACED == 0 {
            let new_z = z - 1 + rng.p_next_int(3);
            let px = get_world_x(p, 1, new_z);
            let py = get_world_y(p, 0);
            let pz = get_world_z(p, 1, new_z);
            if chunk.inside(px, py, pz) && is_interior(ctx, p, 1, 0, new_z, chunk) {
                p.flags |= FL_SPIDER_PLACED;
                spider_add(ctx, spider_key);
                features::structures_set_state(px, py, pz, SCALAR[SC_SPAWNER]);
            }
        }
        section += 1;
    }
    let mut x = 0;
    while x <= 2 {
        let mut z = 0;
        while z <= length {
            set_planks_block(ctx, p, chunk, planks, x, -1, z);
            z += 1;
        }
        x += 1;
    }
    place_double_support(ctx, p, chunk, 0, -1, 2);
    if p.sections > 1 {
        place_double_support(ctx, p, chunk, 0, -1, length - 2);
    }
    if p.flags & FL_RAILS != 0 {
        let rail_ns = SCALAR[SC_RAIL_NS];
        let mut z = 0;
        while z <= length {
            let floor = get_block(ctx, p, 1, -1, z, chunk);
            if !(features::structures_is_air(floor) || !features::structures_is_solid(floor)) {
                let prob = if is_interior(ctx, p, 1, 0, z, chunk) { 0.7 } else { 0.9 };
                maybe_generate_block(ctx, p, chunk, rng, prob, 1, 0, z, rail_ns);
            }
            z += 1;
        }
    }
}

unsafe fn room_post(ctx: i32, p: &Piece, chunk: &BBox) {
    if invalid_location(ctx, p, chunk) {
        return;
    }
    let b = p.bb;
    let air = SCALAR[SC_CAVE_AIR];
    generate_box(ctx, p, chunk, b.x0, b.y0 + 1, b.z0, b.x1, (b.y0 + 3).min(b.y1), b.z1, air, air, false);
    let mut i = 0;
    while i < p.rcnt {
        let e = roombox_get(ctx, p.roff + i);
        generate_box(ctx, p, chunk, e.x0, e.y1 - 2, e.z0, e.x1, e.y1, e.z1, air, air, false);
        i += 1;
    }
    generate_upper_half_sphere(ctx, p, chunk, b.x0, b.y0 + 4, b.z0, b.x1, b.y1, b.z1, air, false);
}

unsafe fn build_find_collision(ctx: i32, from: i32, to: i32, bb: &BBox) -> bool {
    let mut i = from;
    while i < to {
        let q = piece_load(ctx, i);
        if q.bb.intersects(bb) {
            return true;
        }
        i += 1;
    }
    false
}
unsafe fn find_crossing(ctx: i32, build_from: i32, rng: &mut JR, fx: i32, fy: i32, fz: i32, dir: i32) -> Option<BBox> {
    let y1 = if rng.next_int(4) == 0 { 6 } else { 2 };
    let mut bb = match dir {
        DIR_S => BBox::new(-1, 0, 0, 3, y1, 4),
        DIR_W => BBox::new(-4, 0, -1, 0, y1, 3),
        DIR_E => BBox::new(0, 0, -1, 4, y1, 3),
        _ => BBox::new(-1, 0, -4, 3, y1, 0),
    };
    bb.move_by(fx, fy, fz);
    if build_find_collision(ctx, build_from, PIECE_COUNT[ctx as usize], &bb) {
        None
    } else {
        Some(bb)
    }
}
unsafe fn find_stairs(ctx: i32, build_from: i32, fx: i32, fy: i32, fz: i32, dir: i32) -> Option<BBox> {
    let mut bb = match dir {
        DIR_S => BBox::new(0, -5, 0, 2, 2, 8),
        DIR_W => BBox::new(-8, -5, 0, 0, 2, 2),
        DIR_E => BBox::new(0, -5, 0, 8, 2, 2),
        _ => BBox::new(0, -5, -8, 2, 2, 0),
    };
    bb.move_by(fx, fy, fz);
    if build_find_collision(ctx, build_from, PIECE_COUNT[ctx as usize], &bb) {
        None
    } else {
        Some(bb)
    }
}
unsafe fn find_corridor(ctx: i32, build_from: i32, rng: &mut JR, fx: i32, fy: i32, fz: i32, dir: i32) -> Option<BBox> {
    let mut len = rng.next_int(3) + 2;
    while len > 0 {
        let block_len = len * 5;
        let mut bb = match dir {
            DIR_S => BBox::new(0, 0, 0, 2, 2, block_len - 1),
            DIR_W => BBox::new(-(block_len - 1), 0, 0, 0, 2, 2),
            DIR_E => BBox::new(0, 0, 0, block_len - 1, 2, 2),
            _ => BBox::new(0, 0, -(block_len - 1), 2, 2, 0),
        };
        bb.move_by(fx, fy, fz);
        if !build_find_collision(ctx, build_from, PIECE_COUNT[ctx as usize], &bb) {
            return Some(bb);
        }
        len -= 1;
    }
    None
}

unsafe fn generate_and_add(ctx: i32, start_idx: i32, build_from: i32, rng: &mut JR, fx: i32, fy: i32, fz: i32, dir: i32, depth: i32) -> i32 {
    if depth > 8 {
        return -1;
    }
    let start = piece_load(ctx, start_idx);
    if (fx - start.bb.x0).abs() > 80 || (fz - start.bb.z0).abs() > 80 {
        return -1;
    }
    let selection = rng.next_int(100);
    let mut new_piece: Option<Piece> = None;
    if selection >= 80 {
        if let Some(bb) = find_crossing(ctx, build_from, rng, fx, fy, fz, dir) {
            new_piece = Some(Piece {
                kind: PK_CROSSING,
                id: STR_CROSSING,
                ori: 0,
                dir,
                depth: depth + 1,
                bb,
                ty: start.ty,
                flags: if bb.yspan() > 3 { FL_TWO_FLOORED } else { 0 },
                sections: 0,
                roff: 0,
                rcnt: 0,
            });
        }
    } else if selection >= 70 {
        if let Some(bb) = find_stairs(ctx, build_from, fx, fy, fz, dir) {
            new_piece = Some(Piece {
                kind: PK_STAIRS,
                id: STR_STAIRS,
                ori: dir,
                dir,
                depth: depth + 1,
                bb,
                ty: start.ty,
                flags: 0,
                sections: 0,
                roff: 0,
                rcnt: 0,
            });
        }
    } else if let Some(bb) = find_corridor(ctx, build_from, rng, fx, fy, fz, dir) {
        let has_rails = rng.next_int(3) == 0;
        let spider = !has_rails && rng.next_int(23) == 0;
        let sections = if dir == DIR_N || dir == DIR_S {
            fldiv(bb.zspan(), 5)
        } else {
            fldiv(bb.xspan(), 5)
        };
        new_piece = Some(Piece {
            kind: PK_CORRIDOR,
            id: STR_CORRIDOR,
            ori: dir,
            dir,
            depth: depth + 1,
            bb,
            ty: start.ty,
            flags: (if has_rails { FL_RAILS } else { 0 }) | (if spider { FL_SPIDER_CORRIDOR } else { 0 }),
            sections,
            roff: 0,
            rcnt: 0,
        });
    }
    if let Some(p) = new_piece {
        let idx = piece_add(ctx, &p);
        if idx < 0 {
            return -1;
        }
        add_children(ctx, start_idx, build_from, idx, rng);
        return idx;
    }
    -1
}

unsafe fn add_children(ctx: i32, start_idx: i32, build_from: i32, pidx: i32, rng: &mut JR) {
    let p = piece_load(ctx, pidx);
    let b = p.bb;
    let depth = p.depth;
    match p.kind {
        PK_ROOM => {
            let mut height_space = b.yspan() - 3 - 1;
            if height_space <= 0 { height_space = 1; }
            let xspan = b.xspan();
            let mut pos = 0;
            while pos < xspan {
                pos += rng.next_int(xspan);
                if pos + 3 > xspan { break; }
                let fy = b.y0 + rng.next_int(height_space) + 1;
                let child = generate_and_add(ctx, start_idx, build_from, rng, b.x0 + pos, fy, b.z0 - 1, DIR_N, depth);
                if child >= 0 {
                    let cb = piece_load(ctx, child).bb;
                    let ent = BBox::new(cb.x0, cb.y0, b.z0, cb.x1, cb.y1, b.z0 + 1);
                    let off = BOX_COUNT[ctx as usize];
                    if roomebox_add(ctx, &ent) >= 0 {
                        let mut rp = p;
                        if rp.rcnt == 0 { rp.roff = off; }
                        rp.rcnt += 1;
                        piece_store(ctx, pidx, &rp);
                    }
                }
                pos += 4;
            }
            pos = 0;
            let mut rp = piece_load(ctx, pidx);
            while pos < xspan {
                pos += rng.next_int(xspan);
                if pos + 3 > xspan { break; }
                let fy = b.y0 + rng.next_int(height_space) + 1;
                let child = generate_and_add(ctx, start_idx, build_from, rng, b.x0 + pos, fy, b.z1 + 1, DIR_S, depth);
                if child >= 0 {
                    let cb = piece_load(ctx, child).bb;
                    let ent = BBox::new(cb.x0, cb.y0, b.z1 - 1, cb.x1, cb.y1, b.z1);
                    let off = BOX_COUNT[ctx as usize];
                    if roomebox_add(ctx, &ent) >= 0 {
                        if rp.rcnt == 0 { rp.roff = off; }
                        rp.rcnt += 1;
                        piece_store(ctx, pidx, &rp);
                    }
                }
                pos += 4;
            }
            let zspan = b.zspan();
            pos = 0;
            let mut rp = piece_load(ctx, pidx);
            while pos < zspan {
                pos += rng.next_int(zspan);
                if pos + 3 > zspan { break; }
                let fy = b.y0 + rng.next_int(height_space) + 1;
                let child = generate_and_add(ctx, start_idx, build_from, rng, b.x0 - 1, fy, b.z0 + pos, DIR_W, depth);
                if child >= 0 {
                    let cb = piece_load(ctx, child).bb;
                    let ent = BBox::new(b.x0, cb.y0, cb.z0, b.x0 + 1, cb.y1, cb.z1);
                    let off = BOX_COUNT[ctx as usize];
                    if roomebox_add(ctx, &ent) >= 0 {
                        if rp.rcnt == 0 { rp.roff = off; }
                        rp.rcnt += 1;
                        piece_store(ctx, pidx, &rp);
                    }
                }
                pos += 4;
            }
            pos = 0;
            while pos < zspan {
                pos += rng.next_int(zspan);
                if pos + 3 > zspan { break; }
                let fy = b.y0 + rng.next_int(height_space) + 1;
                let child = generate_and_add(ctx, start_idx, build_from, rng, b.x1 + 1, fy, b.z0 + pos, DIR_E, depth);
                if child >= 0 {
                    let cb = piece_load(ctx, child).bb;
                    let ent = BBox::new(b.x1 - 1, cb.y0, cb.z0, b.x1, cb.y1, cb.z1);
                    let off = BOX_COUNT[ctx as usize];
                    if roomebox_add(ctx, &ent) >= 0 {
                        if rp.rcnt == 0 { rp.roff = off; }
                        rp.rcnt += 1;
                        piece_store(ctx, pidx, &rp);
                    }
                }
                pos += 4;
            }
            let _ = rp;
        }
        PK_CROSSING => {
            match p.dir {
                DIR_S => {
                    generate_and_add(ctx, start_idx, build_from, rng, b.x0 + 1, b.y0, b.z1 + 1, DIR_S, depth);
                    generate_and_add(ctx, start_idx, build_from, rng, b.x0 - 1, b.y0, b.z0 + 1, DIR_W, depth);
                    generate_and_add(ctx, start_idx, build_from, rng, b.x1 + 1, b.y0, b.z0 + 1, DIR_E, depth);
                }
                DIR_W => {
                    generate_and_add(ctx, start_idx, build_from, rng, b.x0 + 1, b.y0, b.z0 - 1, DIR_N, depth);
                    generate_and_add(ctx, start_idx, build_from, rng, b.x0 + 1, b.y0, b.z1 + 1, DIR_S, depth);
                    generate_and_add(ctx, start_idx, build_from, rng, b.x0 - 1, b.y0, b.z0 + 1, DIR_W, depth);
                }
                DIR_E => {
                    generate_and_add(ctx, start_idx, build_from, rng, b.x0 + 1, b.y0, b.z0 - 1, DIR_N, depth);
                    generate_and_add(ctx, start_idx, build_from, rng, b.x0 + 1, b.y0, b.z1 + 1, DIR_S, depth);
                    generate_and_add(ctx, start_idx, build_from, rng, b.x1 + 1, b.y0, b.z0 + 1, DIR_E, depth);
                }
                _ => {
                    generate_and_add(ctx, start_idx, build_from, rng, b.x0 + 1, b.y0, b.z0 - 1, DIR_N, depth);
                    generate_and_add(ctx, start_idx, build_from, rng, b.x0 - 1, b.y0, b.z0 + 1, DIR_W, depth);
                    generate_and_add(ctx, start_idx, build_from, rng, b.x1 + 1, b.y0, b.z0 + 1, DIR_E, depth);
                }
            }
            if p.flags & FL_TWO_FLOORED != 0 {
                if rng.next_bool() { generate_and_add(ctx, start_idx, build_from, rng, b.x0 + 1, b.y0 + 4, b.z0 - 1, DIR_N, depth); }
                if rng.next_bool() { generate_and_add(ctx, start_idx, build_from, rng, b.x0 - 1, b.y0 + 4, b.z0 + 1, DIR_W, depth); }
                if rng.next_bool() { generate_and_add(ctx, start_idx, build_from, rng, b.x1 + 1, b.y0 + 4, b.z0 + 1, DIR_E, depth); }
                if rng.next_bool() { generate_and_add(ctx, start_idx, build_from, rng, b.x0 + 1, b.y0 + 4, b.z1 + 1, DIR_S, depth); }
            }
        }
        PK_STAIRS => {
            match p.ori {
                DIR_S => { generate_and_add(ctx, start_idx, build_from, rng, b.x0, b.y0, b.z1 + 1, DIR_S, depth); }
                DIR_W => { generate_and_add(ctx, start_idx, build_from, rng, b.x0 - 1, b.y0, b.z0, DIR_W, depth); }
                DIR_E => { generate_and_add(ctx, start_idx, build_from, rng, b.x1 + 1, b.y0, b.z0, DIR_E, depth); }
                _ => { generate_and_add(ctx, start_idx, build_from, rng, b.x0, b.y0, b.z0 - 1, DIR_N, depth); }
            }
        }
        PK_CORRIDOR => {
            let end_sel = rng.next_int(4);
            match p.ori {
                DIR_S => {
                    if end_sel <= 1 {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x0, fy, b.z1 + 1, p.ori, depth);
                    } else if end_sel == 2 {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x0 - 1, fy, b.z1 - 3, DIR_W, depth);
                    } else {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x1 + 1, fy, b.z1 - 3, DIR_E, depth);
                    }
                }
                DIR_W => {
                    if end_sel <= 1 {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x0 - 1, fy, b.z0, p.ori, depth);
                    } else if end_sel == 2 {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x0, fy, b.z0 - 1, DIR_N, depth);
                    } else {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x0, fy, b.z1 + 1, DIR_S, depth);
                    }
                }
                DIR_E => {
                    if end_sel <= 1 {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x1 + 1, fy, b.z0, p.ori, depth);
                    } else if end_sel == 2 {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x1 - 3, fy, b.z0 - 1, DIR_N, depth);
                    } else {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x1 - 3, fy, b.z1 + 1, DIR_S, depth);
                    }
                }
                _ => {
                    if end_sel <= 1 {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x0, fy, b.z0 - 1, p.ori, depth);
                    } else if end_sel == 2 {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x0 - 1, fy, b.z0, DIR_W, depth);
                    } else {
                        let fy = b.y0 - 1 + rng.next_int(3);
                        generate_and_add(ctx, start_idx, build_from, rng, b.x1 + 1, fy, b.z0, DIR_E, depth);
                    }
                }
            }
            if depth >= 8 {
                return;
            }
            if p.ori == DIR_N || p.ori == DIR_S {
                let mut z = b.z0 + 3;
                while z + 3 <= b.z1 {
                    let sel = rng.next_int(5);
                    if sel == 0 {
                        generate_and_add(ctx, start_idx, build_from, rng, b.x0 - 1, b.y0, z, DIR_W, depth + 1);
                    } else if sel == 1 {
                        generate_and_add(ctx, start_idx, build_from, rng, b.x1 + 1, b.y0, z, DIR_E, depth + 1);
                    }
                    z += 5;
                }
            } else {
                let mut x = b.x0 + 3;
                while x + 3 <= b.x1 {
                    let sel = rng.next_int(5);
                    if sel == 0 {
                        generate_and_add(ctx, start_idx, build_from, rng, x, b.y0, b.z0 - 1, DIR_N, depth + 1);
                    } else if sel == 1 {
                        generate_and_add(ctx, start_idx, build_from, rng, x, b.y0, b.z1 + 1, DIR_S, depth + 1);
                    }
                    x += 5;
                }
            }
        }
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// starts: potential chunks, frequency, entries, generation
// ---------------------------------------------------------------------------
unsafe fn potential(set_idx: i32, cx: i32, cz: i32) -> (i64, i64) {
    let rec = SET_REC[set_idx as usize];
    let spacing = rec[1];
    let separation = rec[2];
    let salt = rec[3];
    let triangular = rec[4] != 0;
    let rx = fldiv(cx, spacing);
    let rz = fldiv(cz, spacing);
    let mut r = JR::new();
    let seed_val = (rx as i64 as u64).wrapping_mul(341873128712u64)
        .wrapping_add((rz as i64 as u64).wrapping_mul(132897987541u64))
        .wrapping_add(SEED)
        .wrapping_add(salt as i64 as u64);
    r.set_seed(seed_val);
    let range = spacing - separation;
    let (ox2, oz2) = if triangular {
        let a = r.next_int(range);
        let b = r.next_int(range);
        let c = r.next_int(range);
        let d = r.next_int(range);
        // Doubled chunk coordinate: 2 * ((a + b) >> 1), integer division like vanilla random_spread.
        (((a + b) & !1) as i64, ((c + d) & !1) as i64)
    } else {
        let a = r.next_int(range);
        let c = r.next_int(range);
        ((a as i64) * 2, (c as i64) * 2)
    };
    let x2 = (rx as i64) * (spacing as i64) * 2 + ox2;
    let z2 = (rz as i64) * (spacing as i64) * 2 + oz2;
    (x2, z2)
}
unsafe fn set_freq(set_idx: i32) -> f64 {
    let rec = SET_REC[set_idx as usize];
    let bits = ((rec[11] as u32 as u64) << 32) | (rec[10] as u32 as u64);
    f64::from_bits(bits)
}
// legacy1 JS calls r.nextInt() with no bound (next(32), not nextInt(max)).
// Patch frequency_pass call above through this helper instead:
unsafe fn frequency_pass_fixed(set_idx: i32, cx: i32, cz: i32) -> bool {
    let rec = SET_REC[set_idx as usize];
    let freq = set_freq(set_idx);
    if freq >= 1.0 {
        return true;
    }
    let red = rec[5];
    let mut r = JR::new();
    if red == 1 {
        let i = cx >> 4;
        let j = cz >> 4;
        let seed = (i as i64 as u64) ^ ((j as i64 as u64) << 4) ^ SEED;
        r.set_seed(seed);
        let _ = r.next(32);
        let bound = (1.0f64 / freq).trunc() as i32;
        return r.next_int(bound) == 0;
    }
    if red == 2 {
        let seed = (cx as i64 as u64).wrapping_mul(341873128712u64)
            .wrapping_add((cz as i64 as u64).wrapping_mul(132897987541u64))
            .wrapping_add(SEED)
            .wrapping_add(10387320u64);
        r.set_seed(seed);
        return r.next_float() < freq;
    }
    if red == 3 {
        r.set_seed(SEED);
        let a = r.next_long();
        let b = r.next_long();
        let seed = (cx as i64 as u64).wrapping_mul(a) ^ (cz as i64 as u64).wrapping_mul(b) ^ SEED;
        r.set_seed(seed);
        return r.next_double() < freq;
    }
    let seed = (rec[3] as i64 as u64).wrapping_mul(341873128712u64)
        .wrapping_add((cx as i64 as u64).wrapping_mul(132897987541u64))
        .wrapping_add(SEED)
        .wrapping_add(cz as i64 as u64);
    r.set_seed(seed);
    r.next_float() < freq
}

unsafe fn select_entry(ctx: i32, set_idx: i32, cx: i32, cz: i32) -> i32 {
    let rec = SET_REC[set_idx as usize];
    let off = rec[8];
    let cnt = rec[9];
    if cnt == 1 {
        return ENTRY_ALL[off as usize];
    }
    let qx = (cx * 16 + 8) >> 2;
    let qz = (cz * 16 + 8) >> 2;
    // abandoned_camp entries are per-biome: the tag check is at the projected
    // WORLD_SURFACE_WG start height (top non-air at chunk center), not y=16.
    let yq = if str_eq(rec[0], "abandoned_camp") {
        let h = s3_height_at(ctx, cx * 16 + 8, cz * 16 + 8, 0);
        if h == i32::MIN { return i32::MIN; }
        h >> 2
    } else {
        16
    };
    let biome = terrain::biome_at_quart(qx, yq, qz);
    let mut i = 0;
    while i < cnt {
        let all = ENTRY_ALL[(off + i) as usize];
        if biome_has_tag(biome, ST_TAG[all as usize]) {
            return all;
        }
        i += 1;
    }
    ENTRY_ALL[off as usize]
}

unsafe fn mineshaft_generate(ctx: i32, all: i32, cx: i32, cz: i32) -> i32 {
    let ty = ST_TYPE[all as usize];
    if ty < 0 || ty >= N_TYPES {
        return -1;
    }
    let save_pieces = PIECE_COUNT[ctx as usize];
    let save_boxes = BOX_COUNT[ctx as usize];
    let mut rng = JR::new();
    rng.set_large_feature_seed(SEED, cx, cz);
    let _ = rng.next_double();
    let west = cx * 16 + 2;
    let north = cz * 16 + 2;
    let max_x = west + 7 + rng.next_int(6);
    let max_y = 54 + rng.next_int(6);
    let max_z = north + 7 + rng.next_int(6);
    let room_bb = BBox::new(west, 50, north, max_x, max_y, max_z);
    let room = Piece {
        kind: PK_ROOM,
        id: STR_ROOM,
        ori: 0,
        dir: 0,
        depth: 0,
        bb: room_bb,
        ty,
        flags: 0,
        sections: 0,
        roff: 0,
        rcnt: 0,
    };
    let room_idx = piece_add(ctx, &room);
    if room_idx < 0 {
        return -1;
    }
    let build_from = room_idx;
    add_children(ctx, room_idx, build_from, room_idx, &mut rng);
    if FAIL {
        return -1;
    }
    // builder bounding box = encapsulate pieces [build_from..count)
    let mut bb = piece_load(ctx, build_from).bb;
    let count = PIECE_COUNT[ctx as usize];
    let mut i = build_from + 1;
    while i < count {
        let q = piece_load(ctx, i).bb;
        if q.x0 < bb.x0 { bb.x0 = q.x0; }
        if q.y0 < bb.y0 { bb.y0 = q.y0; }
        if q.z0 < bb.z0 { bb.z0 = q.z0; }
        if q.x1 > bb.x1 { bb.x1 = q.x1; }
        if q.y1 > bb.y1 { bb.y1 = q.y1; }
        if q.z1 > bb.z1 { bb.z1 = q.z1; }
        i += 1;
    }
    let mut dy: i32;
    if TYPES[ty as usize * 4] == 1 {
        let center_y = bb.center_y();
        let surface = bb.y1.max(SEA);
        let target = if surface <= SEA {
            SEA
        } else {
            SEA + rng.next_int(surface - SEA + 1)
        };
        dy = target - center_y;
        offset_pieces(ctx, build_from, count, dy);
        bb.y0 += dy;
        bb.y1 += dy;
    } else {
        let max_y2 = SEA - 10;
        let mut y1_pos = bb.yspan() + MIN_Y + 1;
        if y1_pos < max_y2 {
            y1_pos += rng.next_int(max_y2 - y1_pos);
        }
        dy = y1_pos - bb.y1;
        offset_pieces(ctx, build_from, count, dy);
        bb.y0 += dy;
        bb.y1 += dy;
    }
    let start_x = cx * 16 + 8;
    let start_y = 50 + dy;
    let start_z = cz * 16;
    let biome = terrain::biome_at_quart(start_x >> 2, start_y >> 2, start_z >> 2);
    if !biome_has_tag(biome, norm_tag(ST_TAG[all as usize])) {
        PIECE_COUNT[ctx as usize] = save_pieces;
        BOX_COUNT[ctx as usize] = save_boxes;
        return -1;
    }
    let pcnt = count - build_from;
    let s = start_new(ctx, all, cx, cz, &bb, build_from, pcnt, dy);
    if s < 0 {
        return -1;
    }
    s
}
unsafe fn offset_pieces(ctx: i32, from: i32, to: i32, dy: i32) {
    let mut i = from;
    while i < to {
        let mut p = piece_load(ctx, i);
        p.bb.y0 += dy;
        p.bb.y1 += dy;
        if p.kind == PK_ROOM && p.rcnt > 0 {
            let mut k = 0;
            while k < p.rcnt {
                let mut e = roombox_get(ctx, p.roff + k);
                e.y0 += dy;
                e.y1 += dy;
                let base = ((ctx as usize) * MAX_ROOMBOX + (p.roff + k) as usize) * 6;
                ROOMBOX[base + 1] = e.y0;
                ROOMBOX[base + 4] = e.y1;
                k += 1;
            }
        }
        piece_store(ctx, i, &p);
        i += 1;
    }
}

unsafe fn simple_generate(ctx: i32, all: i32, cx: i32, cz: i32) -> i32 {
    let kind = ST_KIND[all as usize];
    // The ocean monument's real 26.3 OceanMonumentPieces room graph and
    // painting live in JS (ocean-monument263.js). The facade delegates its
    // starts and painting to the JS context; this Rust pass leaves it out.
    if kind == K_MONUMENT {
        return -1;
    }
    if kind == S3_SIMPLE_TRIAL {
        return s3_trial_generate(ctx, all, cx, cz);
    }
    if kind == S3_SIMPLE_CAMP {
        return s3_camp_generate(ctx, all, cx, cz);
    }
    let qx = (cx * 16 + 8) >> 2;
    let qz = (cz * 16 + 8) >> 2;
    let biome = terrain::biome_at_quart(qx, 16, qz);
    if !biome_has_tag(biome, ST_TAG[all as usize]) {
        return -1;
    }
    let ocean = kind == K_SHIPWRECK || kind == K_BURIED || kind == K_OCEAN_RUIN;
    let bb;
    if kind == K_MONUMENT {
        // Real ocean monument footprint: 58x23x58 centred on the start chunk
        // (cx*16+8) at fixed y=39..61, like OceanMonumentPieces.
        let mx = cx * 16 + 8; let mz = cz * 16 + 8;
        bb = BBox::new(mx - 29, 39, mz - 29, mx + 28, 61, mz + 28);
    } else {
        let base_y;
        if kind == K_BURIED {
            let h = height_get(ctx, cx, cz, 1);
            if h == i32::MIN { return -2; }
            base_y = h - 3;
        } else if ocean {
            let h = height_get(ctx, cx, cz, 1);
            if h == i32::MIN { return -2; }
            base_y = h - 1;
        } else {
            let h = height_get(ctx, cx, cz, 0);
            if h == i32::MIN { return -2; }
            base_y = h;
        }
        bb = BBox::new(cx * 16 + 12, base_y, cz * 16 + 12, cx * 16 + 19, base_y + 7, cz * 16 + 19);
    }
    let piece = Piece {
        kind,
        id: ST_BARE_STR[all as usize],
        ori: 0,
        dir: 0,
        depth: 0,
        bb,
        ty: -1,
        flags: 0,
        sections: 0,
        roff: 0,
        rcnt: 0,
    };
    let pidx = piece_add(ctx, &piece);
    if pidx < 0 {
        return -1;
    }
    let s = start_new(ctx, all, cx, cz, &bb, pidx, 1, 0);
    if s < 0 {
        return -1;
    }
    s
}

unsafe fn chunk_starts(ctx: i32, cx: i32, cz: i32) -> i32 {
    if cache_find(ctx, cx, cz) >= 0 {
        return 0;
    }
    let save_starts = P_COUNT[ctx as usize];
    let save_pieces = PIECE_COUNT[ctx as usize];
    let save_boxes = BOX_COUNT[ctx as usize];
    let mut mask: u64 = 0;
    let mut list = [-1i32; MAX_SETS];
    let mut list_n = 0usize;
    let mut si = 0;
    while si < N_SETS {
        let excl_cnt = SET_REC[si as usize][6];
        if excl_cnt >= 0 {
            let other = SET_REC[si as usize][7];
            let mut excluded = false;
            let mut dx = -excl_cnt;
            while dx <= excl_cnt && !excluded {
                let mut dz = -excl_cnt;
                while dz <= excl_cnt {
                    if dx.abs().max(dz.abs()) > excl_cnt {
                        dz += 1;
                        continue;
                    }
                    let px = cx + dx;
                    let pz = cz + dz;
                    let (x2, z2) = potential(other, px, pz);
                    if x2 == (px as i64) * 2 && z2 == (pz as i64) * 2 && frequency_pass_fixed(other, px, pz) {
                        excluded = true;
                        break;
                    }
                    dz += 1;
                }
                dx += 1;
            }
            if excluded {
                si += 1;
                continue;
            }
        }
        let (x2, z2) = potential(si, cx, cz);
        if x2 != (cx as i64) * 2 || z2 != (cz as i64) * 2 {
            si += 1;
            continue;
        }
        if !frequency_pass_fixed(si, cx, cz) {
            si += 1;
            continue;
        }
        let entry = select_entry(ctx, si, cx, cz);
        if entry == i32::MIN {
            P_COUNT[ctx as usize] = save_starts;
            PIECE_COUNT[ctx as usize] = save_pieces;
            BOX_COUNT[ctx as usize] = save_boxes;
            return 2;
        }
        let start = if set_is_mineshaft(si) {
            mineshaft_generate(ctx, entry, cx, cz)
        } else {
            simple_generate(ctx, entry, cx, cz)
        };
        if start == -2 || H_MISS {
            // height miss: roll back partial allocations for this chunk
            P_COUNT[ctx as usize] = save_starts;
            PIECE_COUNT[ctx as usize] = save_pieces;
            BOX_COUNT[ctx as usize] = save_boxes;
            return 2;
        }
        if FAIL {
            P_COUNT[ctx as usize] = save_starts;
            PIECE_COUNT[ctx as usize] = save_pieces;
            BOX_COUNT[ctx as usize] = save_boxes;
            return 4;
        }
        if start >= 0 {
            if entry < 0 || entry >= 64 {
                FAIL = true;
                P_COUNT[ctx as usize] = save_starts;
                PIECE_COUNT[ctx as usize] = save_pieces;
                BOX_COUNT[ctx as usize] = save_boxes;
                return 4;
            }
            mask |= 1u64 << (entry as u32);
            if list_n < MAX_SETS {
                list[list_n] = start;
                list_n += 1;
            } else {
                FAIL = true;
                P_COUNT[ctx as usize] = save_starts;
                PIECE_COUNT[ctx as usize] = save_pieces;
                BOX_COUNT[ctx as usize] = save_boxes;
                return 4;
            }
        }
        si += 1;
    }
    let mut first = -1i32;
    let mut i = 0;
    while i < list_n {
        let sidx = list[i];
        start_set_field(ctx, sidx, SR_NEXT, first);
        first = sidx;
        i += 1;
    }
    if cache_insert(ctx, cx, cz, mask, first) < 0 {
        P_COUNT[ctx as usize] = save_starts;
        PIECE_COUNT[ctx as usize] = save_pieces;
        BOX_COUNT[ctx as usize] = save_boxes;
        return 4;
    }
    0
}
unsafe fn set_is_mineshaft(si: i32) -> bool {
    str_eq(SET_REC[si as usize][0], "mineshafts")
}
unsafe fn find_start_cached(ctx: i32, all: i32, cx: i32, cz: i32) -> i32 {
    let slot = cache_find(ctx, cx, cz);
    if slot < 0 {
        return -2;
    }
    let base = (ctx as usize) * MAX_CACHE;
    if all < 0 || all >= 64 {
        return -1;
    }
    let mask = CACHE_MASK[base + slot as usize];
    if mask & (1u64 << (all as u32)) == 0 {
        return -1;
    }
    let mut s = CACHE_FIRST[base + slot as usize];
    while s >= 0 {
        if start_load_field(ctx, s, SR_ALL) == all {
            return s;
        }
        s = start_load_field(ctx, s, SR_NEXT);
    }
    -1
}
unsafe fn check_required(ctx: i32, cx: i32, cz: i32, chunk: &BBox) -> i32 {
    // current chunk must be loaded
    let m = features::structures_slot_mode(cx, cz);
    if m == 0 {
        REQ_CX = cx;
        REQ_CZ = cz;
        return 3;
    }
    let mut index = 0;
    while index < N_STRUCT {
        let mut dz = -8;
        while dz <= 8 {
            let mut dx = -8;
            while dx <= 8 {
                let s = find_start_cached(ctx, index, cx + dx, cz + dz);
                if s >= 0 {
                    let poff = start_load_field(ctx, s, SR_POFF);
                    let pcnt = start_load_field(ctx, s, SR_PCNT);
                    let mut i = 0;
                    while i < pcnt {
                        let p = piece_load(ctx, poff + i);
                        let trial_hit = p.kind == K_TRIAL_CHAMBERS
                            && p.bb.x1 + 1 >= chunk.x0 && p.bb.x0 - 1 <= chunk.x1
                            && p.bb.z1 + 1 >= chunk.z0 && p.bb.z0 - 1 <= chunk.z1
                            && p.bb.y1 + 1 >= chunk.y0 && p.bb.y0 - 1 <= chunk.y1;
                        if (p.kind < PK_ROOM || p.kind == K_TRIAL_CHAMBERS || p.kind == K_ABANDONED_CAMP)
                            && (p.bb.intersects(chunk) || trial_hit) {
                            let m = if p.kind == K_TRIAL_CHAMBERS { 1 } else { 0 };
                            let ax = [(p.bb.x0 - m) >> 4, (p.bb.x1 + m) >> 4];
                            let az = [(p.bb.z0 - m) >> 4, (p.bb.z1 + m) >> 4];
                            let mut xi = 0;
                            while xi < 2 {
                                let mut zi = 0;
                                while zi < 2 {
                                    let m2 = features::structures_slot_mode(ax[xi], az[zi]);
                                    if m2 == 0 {
                                        REQ_CX = ax[xi];
                                        REQ_CZ = az[zi];
                                        return 3;
                                    }
                                    zi += 1;
                                }
                                xi += 1;
                            }
                        }
                        i += 1;
                    }
                }
                dx += 1;
            }
            dz += 1;
        }
        index += 1;
    }
    0
}

unsafe fn phase_b(ctx: i32, cx: i32, cz: i32, chunk: &BBox, deco_lo: i32, deco_hi: i32) -> i32 {
    let deco = ((deco_hi as u32 as u64) << 32) | (deco_lo as u32 as u64);
    let mut index = 0;
    while index < N_STRUCT {
        let mut xr = XR::new();
        let mut jr = JR::new();
        let seed = deco.wrapping_add(index as u64).wrapping_add(10000 * 3);
        let rng: &mut dyn PostRng = if ctx == 1 {
            jr.p_set_seed(seed);
            &mut jr
        } else {
            xr.p_set_seed(seed);
            &mut xr
        };
        let mut dz = -8;
        while dz <= 8 {
            let mut dx = -8;
            while dx <= 8 {
                let s = find_start_cached(ctx, index, cx + dx, cz + dz);
                if s >= 0 {
                    let poff = start_load_field(ctx, s, SR_POFF);
                    let pcnt = start_load_field(ctx, s, SR_PCNT);
                    let mut i = 0;
                    while i < pcnt {
                        let pidx = poff + i;
                        let mut p = piece_load(ctx, pidx);
                        // Trial chambers encapsulate terrain in a 1-block ring
                        // outside the piece box; paint such pieces when that
                        // ring touches the chunk.
                        let mut paint_hit = p.bb.intersects(chunk);
                        if !paint_hit && p.kind == K_TRIAL_CHAMBERS {
                            paint_hit = p.bb.x1 + 1 >= chunk.x0 && p.bb.x0 - 1 <= chunk.x1
                                && p.bb.z1 + 1 >= chunk.z0 && p.bb.z0 - 1 <= chunk.z1
                                && p.bb.y1 + 1 >= chunk.y0 && p.bb.y0 - 1 <= chunk.y1;
                        }
                        let template_skip = TEMPLATE_MODE
                            && (p.kind == K_TRIAL_CHAMBERS || p.kind == K_ABANDONED_CAMP
                                || p.kind == K_SHIPWRECK || p.kind == K_IGLOO
                                || p.kind == K_OCEAN_RUIN || p.kind == K_RUINED_PORTAL
                                || p.kind == K_OUTPOST || p.kind == K_VILLAGE);
                        if paint_hit && template_skip {
                            // Keep S3_CUR_* current for later mineshaft pieces, but
                            // emit no blocks for template-backed kinds.
                            S3_CUR_OFF = poff;
                            S3_CUR_CNT = pcnt;
                        } else if paint_hit {
                            S3_CUR_OFF = poff;
                            S3_CUR_CNT = pcnt;
                            if p.kind == K_TRIAL_CHAMBERS {
                                s3_trial_paint(ctx, &p, chunk, rng);
                            } else if p.kind == K_ABANDONED_CAMP {
                                s3_camp_paint(ctx, &p, chunk, rng);
                            } else if p.kind < PK_ROOM {
                                let full = BBox::new(p.bb.x0, p.bb.y0, p.bb.z0, p.bb.x1, p.bb.y1, p.bb.z1);
                                paint_structure(ctx, &p, p.kind, &full);
                            } else if p.kind == PK_ROOM {
                                room_post(ctx, &p, chunk);
                            } else if p.kind == PK_CROSSING {
                                crossing_post(ctx, &mut p, chunk);
                            } else if p.kind == PK_STAIRS {
                                stairs_post(ctx, &mut p, chunk);
                            } else if p.kind == PK_CORRIDOR {
                                let sk = spider_key(index, start_load_field(ctx, s, SR_CX), start_load_field(ctx, s, SR_CZ), i);
                                corridor_post(ctx, &mut p, chunk, rng, sk);
                                piece_store(ctx, pidx, &p);
                            }
                        }
                        i += 1;
                    }
                }
                dx += 1;
            }
            dz += 1;
        }
        if FAIL {
            return 4;
        }
        index += 1;
    }
    0
}

// ---------------------------------------------------------------------------
// exports
// ---------------------------------------------------------------------------
#[no_mangle]
pub extern "C" fn structures26_setup(ptr: i32, len: i32, seed_lo: i32, seed_hi: i32, min_y: i32, height: i32, sea: i32) -> i32 {
    unsafe {
        READY = false;
        if ptr <= 0 || len < 12 {
            return -1;
        }
        TBL_PTR = ptr as usize;
        TBL_LEN = len as usize;
        if *(TBL_PTR as *const u8) != b'S' || *((TBL_PTR + 1) as *const u8) != b'2'
            || *((TBL_PTR + 2) as *const u8) != b'6' || *((TBL_PTR + 3) as *const u8) != b'3' {
            return -2;
        }
        let mut p = TBL_PTR + 4;
        let version = rd_u32(p);
        p += 4;
        if version != 1 {
            return -3;
        }
        let nscalar = rd_u32(p) as usize;
        p += 4;
        if nscalar != SC_N {
            return -4;
        }
        let mut i = 0;
        while i < SC_N {
            SCALAR[i] = rd_i32(p);
            p += 4;
            i += 1;
        }
        let nt = rd_u32(p) as usize;
        p += 4;
        if nt > MAX_TYPES {
            return -5;
        }
        N_TYPES = nt as i32;
        let mut t = 0;
        while t < nt * 4 {
            TYPES[t] = rd_i32(p);
            p += 4;
            t += 1;
        }
        let ns = rd_u32(p) as usize;
        p += 4;
        if ns > MAX_STR {
            return -6;
        }
        N_STR = ns as i32;
        let mut k = 0;
        while k < ns {
            let l = rd_u32(p) as usize;
            p += 4;
            STR_OFF[k] = p - TBL_PTR;
            STR_LEN[k] = l;
            p += l;
            k += 1;
        }
        let no = rd_u32(p) as usize;
        p += 4;
        if no > MAX_ORIENT {
            return -7;
        }
        N_ORIENT = no as i32;
        let mut k = 0;
        while k < no {
            ORIENT_STATE[k] = rd_i32(p);
            p += 4;
            let mut o = 0;
            while o < 5 {
                ORIENT_OUT[k * 5 + o] = rd_u16(p);
                p += 2;
                o += 1;
            }
            k += 1;
        }
        let ntg = rd_u32(p) as usize;
        p += 4;
        if ntg > MAX_TAGS {
            return -8;
        }
        N_TAGS = ntg as i32;
        let mut total = 0usize;
        let mut k = 0;
        while k < ntg {
            TAG_STR[k] = rd_i32(p);
            p += 4;
            let cnt = rd_i32(p);
            p += 4;
            TAG_OFF[k] = total as i32;
            TAG_CNT[k] = cnt;
            if total + cnt as usize > MAX_TAG_MEM {
                return -9;
            }
            let mut j = 0;
            while j < cnt {
                TAG_MEM[total] = rd_i32(p);
                p += 4;
                total += 1;
                j += 1;
            }
            k += 1;
        }
        let nst = rd_u32(p) as usize;
        p += 4;
        if nst > MAX_STRUCT {
            return -10;
        }
        N_STRUCT = nst as i32;
        let mut k = 0;
        while k < nst {
            ST_ID_STR[k] = rd_i32(p);
            ST_BARE_STR[k] = rd_i32(p + 4);
            ST_TAG[k] = rd_i32(p + 8);
            ST_TYPE[k] = rd_i32(p + 12);
            ST_KIND[k] = rd_i32(p + 16);
            p += 20;
            k += 1;
        }
        let nset = rd_u32(p) as usize;
        p += 4;
        if nset > MAX_SETS {
            return -11;
        }
        N_SETS = nset as i32;
        let mut k = 0;
        while k < nset {
            let mut f = 0;
            while f < 12 {
                SET_REC[k][f] = rd_i32(p);
                p += 4;
                f += 1;
            }
            k += 1;
        }
        let nent = rd_u32(p) as usize;
        p += 4;
        if nent > MAX_ENTRIES {
            return -12;
        }
        N_ENTRIES = nent as i32;
        let mut k = 0;
        while k < nent {
            ENTRY_ALL[k] = rd_i32(p);
            ENTRY_W[k] = rd_i32(p + 4);
            p += 8;
            k += 1;
        }
        // structures3 appended section: u32 nNamedStates | (i32 nameStr, i32 stateId)*
        N_NAMED = 0;
        if p + 4 <= TBL_PTR + TBL_LEN {
            let nn = rd_u32(p) as usize;
            p += 4;
            if nn > MAX_NAMED || p + nn * 8 > TBL_PTR + TBL_LEN {
                return -13;
            }
            N_NAMED = nn as i32;
            let mut k = 0;
            while k < nn {
                NAMED_STR[k] = rd_i32(p);
                NAMED_STATE[k] = rd_i32(p + 4);
                p += 8;
                k += 1;
            }
        }
        let mut hi = 0;
        while hi < MAX_HCOLS {
            HCOL_USED[hi] = 0;
            hi += 1;
        }
        HCOL_NEXT = 0;
        let _ = p - TBL_PTR <= TBL_LEN;

        // resolve names/states
        SEED = (((seed_hi as u32 as u64) << 32) | (seed_lo as u32 as u64)) as u64;
        MIN_Y = min_y;
        HEIGHT = height;
        SEA = sea;
        TAG_MINE_BLOCK = -1;
        let mut k = 0;
        while k < N_TAGS {
            if str_eq(TAG_STR[k as usize], "minecraft:mineshaft_blocking") {
                TAG_MINE_BLOCK = k;
            }
            k += 1;
        }
        STR_ROOM = find_str_local("room");
        STR_CORRIDOR = find_str_local("corridor");
        STR_CROSSING = find_str_local("crossing");
        STR_STAIRS = find_str_local("stairs");
        let mut t = 0;
        while t < nt {
            let base = t * 4;
            TYPE_WOOD_NAME[t] = features::structures_state_name(TYPES[base + 1]);
            TYPE_PLANKS_NAME[t] = features::structures_state_name(TYPES[base + 2]);
            TYPE_FENCE_NAME[t] = features::structures_state_name(TYPES[base + 3]);
            t += 1;
        }
        let mut c = 0;
        while c < MAX_CTX {
            reset_ctx(c as i32);
            c += 1;
        }
        let mut sp = 0;
        while sp < MAX_CTX * MAX_SPIDER {
            SPIDER_KEYS[sp] = 0;
            sp += 1;
        }
        READY = true;
        0
    }
}

unsafe fn reset_ctx(ctx: i32) {
    let base = (ctx as usize) * MAX_CACHE;
    let mut i = 0;
    while i < MAX_CACHE {
        CACHE_USED[base + i] = 0;
        i += 1;
    }
    let hb = (ctx as usize) * MAX_HCACHE;
    let mut i = 0;
    while i < MAX_HCACHE {
        HC_USED[hb + i] = 0;
        i += 1;
    }
    HC_COUNT[ctx as usize] = 0;
    CACHE_COUNT[ctx as usize] = 0;
    P_COUNT[ctx as usize] = 0;
    PIECE_COUNT[ctx as usize] = 0;
    BOX_COUNT[ctx as usize] = 0;
    SHAPE_COUNT[ctx as usize] = 0;
}

#[no_mangle]
pub extern "C" fn structures26_set_template_mode(mode: i32) {
    unsafe {
        TEMPLATE_MODE = mode != 0;
    }
}

#[no_mangle]
pub extern "C" fn structures26_reset(ctx: i32) {
    unsafe {
        if ctx >= 0 && (ctx as usize) < MAX_CTX {
            reset_ctx(ctx);
        }
    }
}

#[no_mangle]
pub extern "C" fn structures26_chunk(ctx: i32, cx: i32, cz: i32, deco_lo: i32, deco_hi: i32) -> i32 {
    unsafe {
        if !READY || ctx < 0 || (ctx as usize) >= MAX_CTX {
            return 4;
        }
        // A target chunk needs up to 17x17 = 289 start-cache entries. When the
        // cache or the piece/start arenas get close to their bounds, clear the
        // context and rebuild only this chunk's neighbourhood. The generator
        // reads this chunk's starts right after placement, and subsequently
        // rebuilt neighbours are recomputed on demand.
        let ci = ctx as usize;
        if CACHE_COUNT[ci] + 289 > MAX_CACHE as i32
            || P_COUNT[ci] * 4 > MAX_STARTS as i32 * 3
            || PIECE_COUNT[ci] * 4 > MAX_PIECES as i32 * 3
            || BOX_COUNT[ci] * 4 > MAX_ROOMBOX as i32 * 3
        {
            reset_ctx(ctx);
        }
        FAIL = false;
        H_MISS = false;
        features::structures_set_origin(cx, cz);
        let mut dz = -8;
        while dz <= 8 {
            let mut dx = -8;
            while dx <= 8 {
                let rc = chunk_starts(ctx, cx + dx, cz + dz);
                if rc != 0 {
                    return rc;
                }
                dx += 1;
            }
            dz += 1;
        }
        let chunk = BBox::new(cx * 16, MIN_Y + 1, cz * 16, cx * 16 + 15, MIN_Y + HEIGHT - 1, cz * 16 + 15);
        let rc = check_required(ctx, cx, cz, &chunk);
        if rc != 0 {
            return rc;
        }
        let rc = phase_b(ctx, cx, cz, &chunk, deco_lo, deco_hi);
        if rc != 0 {
            return rc;
        }
        // A camp beard height column may have been evicted or missing during
        // phase_b; ask the host for that height chunk and retry the paint.
        if H_MISS {
            return 2;
        }
        0
    }
}

#[no_mangle]
pub extern "C" fn structures26_req_cx() -> i32 { unsafe { REQ_CX } }
#[no_mangle]
pub extern "C" fn structures26_req_cz() -> i32 { unsafe { REQ_CZ } }
#[no_mangle]
pub extern "C" fn structures26_req_mode() -> i32 { unsafe { REQ_MODE } }
#[no_mangle]
pub extern "C" fn structures26_req_ctx() -> i32 { unsafe { REQ_CTX } }
#[no_mangle]
pub extern "C" fn structures26_scratch_ptr() -> i32 { unsafe { SCRATCH.as_ptr() as i32 } }

#[no_mangle]
pub extern "C" fn structures26_height_fill() -> i32 {
    unsafe {
        let ctx = REQ_CTX;
        if ctx < 0 || (ctx as usize) >= MAX_CTX {
            return -1;
        }
        let mode = REQ_MODE;
        let water = SCALAR[SC_WATER];
        let mut cols = [0i32; 256];
        let max_top = HEIGHT - 1;
        let mut lz = 0usize;
        while lz < 16 {
            let mut lx = 0usize;
            while lx < 16 {
                let col = (lz << 4) | lx;
                let mut top = max_top;
                while top >= 0 {
                    let s = SCRATCH[col + ((top as usize) << 8)] as i32;
                    if features::structures_is_air(s) {
                        top -= 1;
                        continue;
                    }
                    if mode == 1 && s == water {
                        top -= 1;
                        continue;
                    }
                    break;
                }
                cols[col] = if top < 0 { MIN_Y } else { MIN_Y + top + 1 };
                lx += 1;
            }
            lz += 1;
        }
        let h = cols[4 + (4 << 4)];
        hcol_put(REQ_CX, REQ_CZ, mode, &cols);
        height_cache_put(ctx, REQ_CX, REQ_CZ, mode, h);
        h
    }
}

#[no_mangle]
pub extern "C" fn structures26_start_index(ctx: i32, all: i32, cx: i32, cz: i32) -> i32 {
    unsafe {
        if ctx < 0 || (ctx as usize) >= MAX_CTX || all < 0 || all >= N_STRUCT {
            return -1;
        }
        find_start_cached(ctx, all, cx, cz)
    }
}
#[no_mangle]
pub extern "C" fn structures26_ser_ptr() -> i32 { unsafe { SER.as_ptr() as i32 } }

#[no_mangle]
pub extern "C" fn structures26_start_fields(ctx: i32, idx: i32) -> i32 {
    unsafe {
        if ctx < 0 || (ctx as usize) >= MAX_CTX || idx < 0 || idx >= MAX_STARTS as i32 {
            return -1;
        }
        let mut i = 0;
        while i < 11 {
            SER[i] = start_load_field(ctx, idx, i);
            i += 1;
        }
        11
    }
}
#[no_mangle]
pub extern "C" fn structures26_piece_fields(ctx: i32, idx: i32) -> i32 {
    unsafe {
        if ctx < 0 || (ctx as usize) >= MAX_CTX || idx < 0 || idx >= MAX_PIECES as i32 {
            return -1;
        }
        let base = ((ctx as usize) * MAX_PIECES + idx as usize) * PC_LEN;
        let mut i = 0;
        while i < PC_LEN {
            SER[i] = PIECES[base + i];
            i += 1;
        }
        16
    }
}
#[no_mangle]
pub extern "C" fn structures26_shape_count(ctx: i32) -> i32 {
    unsafe {
        if ctx < 0 || (ctx as usize) >= MAX_CTX { 0 } else { SHAPE_COUNT[ctx as usize] }
    }
}
#[no_mangle]
pub extern "C" fn structures26_shape_ptr(ctx: i32) -> i32 {
    unsafe {
        if ctx < 0 || (ctx as usize) >= MAX_CTX { 0 } else { SHAPES[(ctx as usize) * MAX_SHAPES * 3..].as_ptr() as i32 }
    }
}
#[no_mangle]
pub extern "C" fn structures26_clear_shapes(ctx: i32) {
    unsafe {
        if ctx >= 0 && (ctx as usize) < MAX_CTX {
            SHAPE_COUNT[ctx as usize] = 0;
        }
    }
}
#[no_mangle]
pub extern "C" fn structures26_static_end() -> i32 {
    unsafe { SCRATCH.as_ptr() as i32 + (MAX_SCRATCH * 2) as i32 }
}

// Trial chambers and abandoned camps (included in this module so they can use
// the shared piece/table/RNG helpers).
include!("structures3_trial.rs");
include!("structures3_camp.rs");
