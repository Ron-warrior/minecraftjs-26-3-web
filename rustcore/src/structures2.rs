// structures2.rs — 26.3 modern structures (second structure module).
//
// New structures that the game did not have yet:
//   overworld: stronghold, ancient city, woodland mansion, trail ruins
//   nether:    nether fortress, bastion remnant, nether fossil
//   end:       end city (with end ship)
//
// This module is self-contained: it does not touch structures.rs and nothing
// in the existing generator calls it yet. It takes the world data it needs
// from the host through a small request/provide protocol:
//
//   structures2_setup(ptr, len, seed_lo, seed_hi, dim) -> 0 ok, <0 error
//       dim: 0 overworld, 1 nether, 2 end.
//   structures2_reset(ctx)            clear one context (caches + output)
//   structures2_chunk(ctx, cx, cz) -> rc
//       0  done: starts in the 17x17 chunk window are cached and every
//          piece that overlaps chunk (cx, cz) is written into the output
//          volume; read it with structures2_out_ptr(ctx)
//       2  the host must supply data: read structures2_req_kind(),
//          structures2_req_cx(), structures2_req_cz(), structures2_req_a(),
//          fill structures2_scratch_ptr() and call structures2_provide(),
//          then call structures2_chunk(ctx, cx, cz) again.
//          kind 1: biome id at chunk centre quart (req_cx, req_a, req_cz)
//                  1 i32 at scratch
//          kind 2: heightmap of chunk (req_cx, req_cz), mode req_a
//                  (0 = top non-air y, 1 = top solid/floor y), 256 i32 at
//                  scratch in order z*16+x
//          kind 3: biome id at quart (req_cx, req_a, req_cz), 1 i32
//          kind 4: biome ids of the 57x57 quart square around chunk
//                  (req_cx, req_cz) at quart y 0, order dz=-28..28, dx=-28..28
//                  3249 i32 (stronghold ring biome search)
//   start / piece queries for cached starts:
//     structures2_start_count(ctx, cx, cz)
//     structures2_start_fields(ctx, cx, cz, sidx) -> 12 i32 in S2_SER
//     structures2_piece_fields(ctx, cx, cz, sidx, pidx) -> 16 i32 in S2_SER
//     structures2_count_start(ctx, cx, cz, sidx) -> total non-air blocks
//   structures2_type_name(i) -> string index, structures2_str_ptr/len(i)
//
// Placement rules, piece assembly and block palettes follow vanilla 26.3
// (structure sets: ancient_cities 24/8/20083232 linear, trail_ruins
// 34/8/83469867 linear, woodland_mansions 80/20/10387319 triangular,
// nether_complexes 27/4/30084232 (fortress 2, bastion 3), nether_fossils
// 2/1/14357921, end_cities 20/11/10387313 triangular, strongholds concentric
// rings distance 32 spread 3 count 128) and the block palettes from the 26.3
// registry (app/data/mc263-structures2.bin, built by
// tools/build-structures2-tables.mjs).
//
// Parts of the stronghold, nether fortress, woodland mansion and end city
// piece assembly and block geometry are derived from Horizon
// (https://github.com/horizon-rust/horizon, LGPL-3.0-or-later). See NOTICE.

use std::vec::Vec;

const S2_MAX_CTX: usize = 2;
const S2_MIN_Y: i32 = -64;
const S2_HEIGHT: i32 = 384;
const OUT_SIZE: usize = 16 * 16 * 384;
const MAX_STR: usize = 128;
const MAX_TAGS: usize = 16;
const MAX_TAG_MEM: usize = 1024;
const SC_N: usize = 121;
const STAIR_N: usize = 15;
const FENCE_N: usize = 6;
const DOOR_N: usize = 3;
const FRAME_N: usize = 1;
const TORCH_N: usize = 1;

// scalar slots (order must match tools/build-structures2-tables.mjs)
const SC_STONE_BRICKS: usize = 0;
const SC_MOSSY_STONE_BRICKS: usize = 1;
const SC_CRACKED_STONE_BRICKS: usize = 2;
const SC_INFESTED_STONE_BRICKS: usize = 3;
const SC_CHISELED_STONE_BRICKS: usize = 4;
const SC_CAVE_AIR: usize = 5;
const SC_STONE: usize = 6;
const SC_COBBLESTONE: usize = 7;
const SC_MOSSY_COBBLESTONE: usize = 8;
const SC_SMOOTH_STONE: usize = 9;
const SC_STONE_BRICK_SLAB: usize = 10;
const SC_SMOOTH_STONE_SLAB: usize = 11;
const SC_SMOOTH_STONE_SLAB_DOUBLE: usize = 12;
const SC_OAK_PLANKS: usize = 13;
const SC_OAK_LOG: usize = 14;
const SC_BOOKSHELF: usize = 15;
const SC_GLASS: usize = 16;
const SC_TORCH: usize = 17;
const SC_CHEST: usize = 18;
const SC_SPAWNER: usize = 19;
const SC_LAVA: usize = 20;
const SC_WATER: usize = 21;
const SC_END_PORTAL: usize = 22;
const SC_OBSIDIAN: usize = 23;
const SC_CRYING_OBSIDIAN: usize = 24;
const SC_OAK_SLAB: usize = 25;
const SC_OAK_TRAPDOOR: usize = 26;
const SC_CAMPFIRE: usize = 27;
const SC_SOUL_LANTERN: usize = 28;
const SC_DARK_OAK_PLANKS: usize = 29;
const SC_DARK_OAK_LOG: usize = 30;
const SC_DARK_OAK_LEAVES: usize = 31;
const SC_BIRCH_PLANKS: usize = 32;
const SC_DARK_OAK_SLAB: usize = 33;
const SC_DARK_OAK_PRESSURE_PLATE: usize = 34;
const SC_DARK_OAK_TRAPDOOR: usize = 35;
const SC_COBWEB: usize = 36;
const SC_WHITE_WOOL: usize = 37;
const SC_RED_WOOL: usize = 38;
const SC_YELLOW_WOOL: usize = 39;
const SC_BLACK_WOOL: usize = 40;
const SC_RED_CARPET: usize = 41;
const SC_WHITE_CARPET: usize = 42;
const SC_YELLOW_CARPET: usize = 43;
const SC_BLACK_CARPET: usize = 44;
const SC_ALLIUM: usize = 45;
const SC_ROSE_BUSH: usize = 46;
const SC_DEEPSLATE: usize = 47;
const SC_DEEPSLATE_BRICKS: usize = 48;
const SC_CRACKED_DEEPSLATE_BRICKS: usize = 49;
const SC_DEEPSLATE_TILES: usize = 50;
const SC_CRACKED_DEEPSLATE_TILES: usize = 51;
const SC_COBBLED_DEEPSLATE: usize = 52;
const SC_REINFORCED_DEEPSLATE: usize = 53;
const SC_CHISELED_DEEPSLATE: usize = 54;
const SC_SCULK: usize = 55;
const SC_SCULK_VEIN: usize = 56;
const SC_SCULK_SENSOR: usize = 57;
const SC_SCULK_CATALYST: usize = 58;
const SC_SCULK_SHRIEKER: usize = 59;
const SC_GRAY_WOOL: usize = 60;
const SC_CYAN_WOOL: usize = 61;
const SC_LIGHT_BLUE_WOOL: usize = 62;
const SC_BLUE_WOOL: usize = 63;
const SC_WHITE_CANDLE: usize = 64;
const SC_BLACK_CANDLE: usize = 65;
const SC_DIRT: usize = 66;
const SC_COARSE_DIRT: usize = 67;
const SC_GRAVEL: usize = 68;
const SC_MUD: usize = 69;
const SC_MUD_BRICKS: usize = 70;
const SC_PACKED_MUD: usize = 71;
const SC_TERRACOTTA: usize = 72;
const SC_WHITE_TERRACOTTA: usize = 73;
const SC_SAND: usize = 74;
const SC_ROOTED_DIRT: usize = 75;
const SC_SUSPICIOUS_GRAVEL: usize = 76;
const SC_SUSPICIOUS_SAND: usize = 77;
const SC_NETHER_BRICKS: usize = 78;
const SC_NETHERRACK: usize = 79;
const SC_SOUL_SAND: usize = 80;
const SC_SOUL_SOIL: usize = 81;
const SC_NETHER_WART: usize = 82;
const SC_NETHER_WART_BLOCK: usize = 83;
const SC_MAGMA_BLOCK: usize = 84;
const SC_BONE_BLOCK: usize = 85;
const SC_QUARTZ_BLOCK: usize = 86;
const SC_COAL_ORE: usize = 87;
const SC_NETHER_QUARTZ_ORE: usize = 88;
const SC_NETHER_GOLD_ORE: usize = 89;
const SC_WITHER_SKELETON_SKULL: usize = 90;
const SC_BLACKSTONE: usize = 91;
const SC_POLISHED_BLACKSTONE: usize = 92;
const SC_POLISHED_BLACKSTONE_BRICKS: usize = 93;
const SC_CHISELED_POLISHED_BLACKSTONE: usize = 94;
const SC_CRACKED_POLISHED_BLACKSTONE_BRICKS: usize = 95;
const SC_GILDED_BLACKSTONE: usize = 96;
const SC_GOLD_BLOCK: usize = 97;
const SC_BASALT: usize = 98;
const SC_POLISHED_BASALT: usize = 99;
const SC_SMOOTH_BASALT: usize = 100;
const SC_BLACKSTONE_SLAB: usize = 101;
const SC_POLISHED_BLACKSTONE_BRICK_SLAB: usize = 102;
const SC_POLISHED_BLACKSTONE_PRESSURE_PLATE: usize = 103;
const SC_IRON_CHAIN: usize = 104;
const SC_SHROOMLIGHT: usize = 105;
const SC_PURPUR_BLOCK: usize = 106;
const SC_PURPUR_PILLAR: usize = 107;
const SC_PURPUR_SLAB: usize = 108;
const SC_END_STONE_BRICKS: usize = 109;
const SC_END_STONE: usize = 110;
const SC_END_ROD: usize = 111;
const SC_CHORUS_PLANT: usize = 112;
const SC_CHORUS_FLOWER: usize = 113;
const SC_MAGENTA_STAINED_GLASS: usize = 114;
const SC_WHITE_STAINED_GLASS: usize = 115;
const SC_MAGENTA_GLAZED_TERRACOTTA: usize = 116;
const SC_LODESTONE: usize = 117;
const SC_BREWING_STAND: usize = 118;
const SC_IRON_BLOCK: usize = 119;
const SC_CRIMSON_PLANKS: usize = 120;

// directed families
const SF_STONE_BRICK: usize = 0;
const SF_COBBLESTONE: usize = 1;
const SF_MOSSY_STONE_BRICK: usize = 2;
const SF_DEEPSLATE_TILE: usize = 3;
const SF_DEEPSLATE_BRICK: usize = 4;
const SF_COBBLED_DEEPSLATE: usize = 5;
const SF_BLACKSTONE: usize = 6;
const SF_POLISHED_BLACKSTONE_BRICK: usize = 7;
const SF_POLISHED_BLACKSTONE: usize = 8;
const SF_NETHER_BRICK: usize = 9;
const SF_PURPUR: usize = 10;
const SF_END_STONE_BRICK: usize = 11;
const SF_OAK: usize = 12;
const SF_DARK_OAK: usize = 13;
const SF_BIRCH: usize = 14;

const FF_OAK: usize = 0;
const FF_BIRCH: usize = 1;
const FF_DARK_OAK: usize = 2;
const FF_NETHER_BRICK: usize = 3;
const FF_IRON_BARS: usize = 4;
const FF_GLASS_PANE: usize = 5;

const DF_OAK: usize = 0;
const DF_DARK_OAK: usize = 1;
const DF_IRON: usize = 2;

const TF_WALL_TORCH: usize = 0;

// structure types (order of structures2_type_name)
const TY_STRONGHOLD: i32 = 0;
const TY_ANCIENT_CITY: i32 = 1;
const TY_MANSION: i32 = 2;
const TY_TRAIL_RUINS: i32 = 3;
const TY_FORTRESS: i32 = 4;
const TY_BASTION: i32 = 5;
const TY_FOSSIL: i32 = 6;
const TY_END_CITY: i32 = 7;
const TY_N: usize = 8;

// directions / rotations
const N_DIR: i32 = 0;
const E_DIR: i32 = 1;
const S_DIR: i32 = 2;
const W_DIR: i32 = 3;

// biome tag indices (order of TAGS in the table builder)
const TAG_STRONGHOLD: usize = 0;
const TAG_ANCIENT_CITY: usize = 1;
const TAG_MANSION: usize = 2;
const TAG_TRAIL_RUINS: usize = 3;
const TAG_FORTRESS: usize = 4;
const TAG_BASTION: usize = 5;
const TAG_FOSSIL: usize = 6;
const TAG_END_CITY: usize = 7;
const TAG_BIASED: usize = 8;

// start record (12 i32)
const SR_LEN: usize = 12;
const SR_TY: usize = 0;
const SR_CX: usize = 1;
const SR_CZ: usize = 2;
const SR_BB: usize = 3; // 3..9
const SR_POFF: usize = 9;
const SR_PCNT: usize = 10;

// piece record (16 i32)
const PC_LEN: usize = 16;
const PC_KIND: usize = 0;
const PC_NAME: usize = 1;
const PC_TY: usize = 2;
const PC_FRAME: usize = 3;
const PC_ROT: usize = 4;
const PC_DEPTH: usize = 5;
const PC_BB: usize = 6; // 6..12
const PC_F0: usize = 12;
const PC_F1: usize = 13;
const PC_F2: usize = 14;
const PC_BLOCKS: usize = 15;

const MAX_STARTS: usize = 512;
const MAX_PIECES: usize = 1536;
const CH_N: usize = 2048;
const BC_N: usize = 512;
const BP_N: usize = 1024;
const H_N: usize = 128;
const RSQ_N: usize = 2;
const NRING: usize = 128;
const RING_REACH: i32 = 8;
const RSQ_W: usize = 57;
const RSQ_LEN: usize = RSQ_W * RSQ_W;

static mut S2_READY: bool = false;
// Template mode: keep placement and start records, skip procedural block
// rendering for template-backed structure types. Set by the host, default off.
static mut S2_TEMPLATE_MODE: bool = false;
static mut S2_SEED: u64 = 0;
static mut S2_DIM: i32 = 0;
static mut S2_TBL_PTR: usize = 0;
static mut S2_N_STR: i32 = 0;
// All large arrays live in the reserved 24.0625..25.0625 MiB region so the
// static data segment stays below D263_BASE (6.25 MiB). See fixedmem.rs.
const S2_ARENA_BASE: usize = 24 * 1024 * 1024 + 64 * 1024;
const S2_ARENA_LIMIT: usize = 1024 * 1024;

#[repr(C)]
struct S2Arena {
    str_off: [usize; MAX_STR],
    str_len: [usize; MAX_STR],
    scalar: [i32; SC_N],
    stair: [i32; STAIR_N * 4],
    fence: [i32; FENCE_N * 16],
    door: [i32; DOOR_N * 8],
    frame_s: [i32; FRAME_N * 8],
    torch: [i32; TORCH_N * 4],
    tag_str: [i32; MAX_TAGS],
    tag_off: [i32; MAX_TAGS],
    tag_cnt: [i32; MAX_TAGS],
    tag_mem: [i32; MAX_TAG_MEM],
    ring_x: [i32; NRING],
    ring_z: [i32; NRING],
    ring_rnd: [u64; NRING],
    ring_done: [u8; S2_MAX_CTX * NRING],
    ring_lx: [i32; S2_MAX_CTX * NRING],
    ring_lz: [i32; S2_MAX_CTX * NRING],
    rsq_used: [u8; S2_MAX_CTX * RSQ_N],
    rsq_rx: [i32; S2_MAX_CTX * RSQ_N],
    rsq_rz: [i32; S2_MAX_CTX * RSQ_N],
    rsq_data: [[i32; RSQ_LEN]; S2_MAX_CTX * RSQ_N],
    bc_used: [u8; S2_MAX_CTX * BC_N],
    bc_cx: [i32; S2_MAX_CTX * BC_N],
    bc_cz: [i32; S2_MAX_CTX * BC_N],
    bc_qy: [i32; S2_MAX_CTX * BC_N],
    bc_val: [i32; S2_MAX_CTX * BC_N],
    bp_used: [u8; S2_MAX_CTX * BP_N],
    bp_qx: [i32; S2_MAX_CTX * BP_N],
    bp_qy: [i32; S2_MAX_CTX * BP_N],
    bp_qz: [i32; S2_MAX_CTX * BP_N],
    bp_val: [i32; S2_MAX_CTX * BP_N],
    h_used: [u8; S2_MAX_CTX * H_N],
    h_cx: [i32; S2_MAX_CTX * H_N],
    h_cz: [i32; S2_MAX_CTX * H_N],
    h_mode: [i32; S2_MAX_CTX * H_N],
    h_val: [[i16; 256]; S2_MAX_CTX * H_N],
    ch_used: [u8; S2_MAX_CTX * CH_N],
    ch_cx: [i32; S2_MAX_CTX * CH_N],
    ch_cz: [i32; S2_MAX_CTX * CH_N],
    ch_first: [i32; S2_MAX_CTX * CH_N],
    ch_cnt: [i32; S2_MAX_CTX * CH_N],
    ch_count: [i32; S2_MAX_CTX],
    starts: [[i32; SR_LEN]; S2_MAX_CTX * MAX_STARTS],
    start_count: [i32; S2_MAX_CTX],
    pieces: [[i32; PC_LEN]; S2_MAX_CTX * MAX_PIECES],
    piece_count: [i32; S2_MAX_CTX],
    out: [u16; S2_MAX_CTX * OUT_SIZE],
    in_buf: [i32; RSQ_LEN],
    ser: [i32; 64],
}

const _: () = assert!(core::mem::size_of::<S2Arena>() <= S2_ARENA_LIMIT);

macro_rules! s2_fixed {
    ($name:ident, $field:ident, $ty:ty) => {
        static mut $name: crate::fixedmem::Fixed<$ty> =
            crate::fixedmem::Fixed::new(S2_ARENA_BASE + core::mem::offset_of!(S2Arena, $field));
    };
}

s2_fixed!(S2_STR_OFF, str_off, [usize; MAX_STR]);
s2_fixed!(S2_STR_LEN, str_len, [usize; MAX_STR]);
s2_fixed!(S2_SCALAR, scalar, [i32; SC_N]);
s2_fixed!(S2_STAIR, stair, [i32; STAIR_N * 4]);
s2_fixed!(S2_FENCE, fence, [i32; FENCE_N * 16]);
s2_fixed!(S2_DOOR, door, [i32; DOOR_N * 8]);
s2_fixed!(S2_FRAME_S, frame_s, [i32; FRAME_N * 8]);
s2_fixed!(S2_TORCH, torch, [i32; TORCH_N * 4]);
s2_fixed!(S2_TAG_STR, tag_str, [i32; MAX_TAGS]);
s2_fixed!(S2_TAG_OFF, tag_off, [i32; MAX_TAGS]);
s2_fixed!(S2_TAG_CNT, tag_cnt, [i32; MAX_TAGS]);
s2_fixed!(S2_TAG_MEM, tag_mem, [i32; MAX_TAG_MEM]);
s2_fixed!(S2_RING_X, ring_x, [i32; NRING]);
s2_fixed!(S2_RING_Z, ring_z, [i32; NRING]);
s2_fixed!(S2_RING_RND, ring_rnd, [u64; NRING]);
s2_fixed!(S2_RING_DONE, ring_done, [u8; S2_MAX_CTX * NRING]);
s2_fixed!(S2_RING_LX, ring_lx, [i32; S2_MAX_CTX * NRING]);
s2_fixed!(S2_RING_LZ, ring_lz, [i32; S2_MAX_CTX * NRING]);
s2_fixed!(S2_RSQ_USED, rsq_used, [u8; S2_MAX_CTX * RSQ_N]);
s2_fixed!(S2_RSQ_RX, rsq_rx, [i32; S2_MAX_CTX * RSQ_N]);
s2_fixed!(S2_RSQ_RZ, rsq_rz, [i32; S2_MAX_CTX * RSQ_N]);
s2_fixed!(S2_RSQ_DATA, rsq_data, [[i32; RSQ_LEN]; S2_MAX_CTX * RSQ_N]);
s2_fixed!(S2_BC_USED, bc_used, [u8; S2_MAX_CTX * BC_N]);
s2_fixed!(S2_BC_CX, bc_cx, [i32; S2_MAX_CTX * BC_N]);
s2_fixed!(S2_BC_CZ, bc_cz, [i32; S2_MAX_CTX * BC_N]);
s2_fixed!(S2_BC_QY, bc_qy, [i32; S2_MAX_CTX * BC_N]);
s2_fixed!(S2_BC_VAL, bc_val, [i32; S2_MAX_CTX * BC_N]);
s2_fixed!(S2_BP_USED, bp_used, [u8; S2_MAX_CTX * BP_N]);
s2_fixed!(S2_BP_QX, bp_qx, [i32; S2_MAX_CTX * BP_N]);
s2_fixed!(S2_BP_QY, bp_qy, [i32; S2_MAX_CTX * BP_N]);
s2_fixed!(S2_BP_QZ, bp_qz, [i32; S2_MAX_CTX * BP_N]);
s2_fixed!(S2_BP_VAL, bp_val, [i32; S2_MAX_CTX * BP_N]);
s2_fixed!(S2_H_USED, h_used, [u8; S2_MAX_CTX * H_N]);
s2_fixed!(S2_H_CX, h_cx, [i32; S2_MAX_CTX * H_N]);
s2_fixed!(S2_H_CZ, h_cz, [i32; S2_MAX_CTX * H_N]);
s2_fixed!(S2_H_MODE, h_mode, [i32; S2_MAX_CTX * H_N]);
s2_fixed!(S2_H_VAL, h_val, [[i16; 256]; S2_MAX_CTX * H_N]);
s2_fixed!(S2_CH_USED, ch_used, [u8; S2_MAX_CTX * CH_N]);
s2_fixed!(S2_CH_CX, ch_cx, [i32; S2_MAX_CTX * CH_N]);
s2_fixed!(S2_CH_CZ, ch_cz, [i32; S2_MAX_CTX * CH_N]);
s2_fixed!(S2_CH_FIRST, ch_first, [i32; S2_MAX_CTX * CH_N]);
s2_fixed!(S2_CH_CNT, ch_cnt, [i32; S2_MAX_CTX * CH_N]);
s2_fixed!(S2_CH_COUNT, ch_count, [i32; S2_MAX_CTX]);
s2_fixed!(S2_STARTS, starts, [[i32; SR_LEN]; S2_MAX_CTX * MAX_STARTS]);
s2_fixed!(S2_START_COUNT, start_count, [i32; S2_MAX_CTX]);
s2_fixed!(S2_PIECES, pieces, [[i32; PC_LEN]; S2_MAX_CTX * MAX_PIECES]);
s2_fixed!(S2_PIECE_COUNT, piece_count, [i32; S2_MAX_CTX]);
s2_fixed!(S2_OUT, out, [u16; S2_MAX_CTX * OUT_SIZE]);
s2_fixed!(S2_IN_BUF, in_buf, [i32; RSQ_LEN]);
s2_fixed!(S2_SER, ser, [i32; 64]);

// request state
static mut S2_REQ_KIND: i32 = 0;
static mut S2_REQ_CX: i32 = 0;
static mut S2_REQ_CZ: i32 = 0;
static mut S2_REQ_A: i32 = 0;
static mut S2_REQ_CTX: i32 = 0;

// ---------------------------------------------------------------------------
// java.util.Random (LCG)
// ---------------------------------------------------------------------------
#[derive(Clone, Copy)]
struct JR {
    s: u64,
}
impl JR {
    fn new() -> JR {
        JR { s: 0 }
    }
    fn set_seed(&mut self, seed: u64) {
        self.s = (seed ^ 0x5DEECE66D) & 0xFFFF_FFFF_FFFF;
    }
    fn next(&mut self, bits: u32) -> i32 {
        self.s = self.s.wrapping_mul(0x5DEECE66D).wrapping_add(0xB) & 0xFFFF_FFFF_FFFF;
        let v = (self.s >> (48 - bits)) as u32;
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
        if bound & -bound == bound {
            let log2 = 31 - (bound as u32).leading_zeros();
            return ((self.next(31) as u32) >> (31 - log2)) as i32;
        }
        let bits = self.next(31);
        bits % bound
    }
    fn next_bool(&mut self) -> bool {
        self.next(1) != 0
    }
    fn next_float(&mut self) -> f64 {
        (self.next(24) as f64) / 16777216.0
    }
    fn next_double(&mut self) -> f64 {
        let hi = self.next(26) as f64;
        let lo = self.next(27) as f64;
        (hi * 134217728.0 + lo) / 9007199254740992.0
    }
    fn next_long(&mut self) -> u64 {
        let a = self.next(32) as i64;
        let b = self.next(32) as i64;
        ((a << 32) + b) as u64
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
    fn xspan(&self) -> i32 {
        self.x1 - self.x0 + 1
    }
    fn yspan(&self) -> i32 {
        self.y1 - self.y0 + 1
    }
    fn zspan(&self) -> i32 {
        self.z1 - self.z0 + 1
    }
    fn move_by(&mut self, dx: i32, dy: i32, dz: i32) {
        self.x0 += dx;
        self.x1 += dx;
        self.y0 += dy;
        self.y1 += dy;
        self.z0 += dz;
        self.z1 += dz;
    }
    fn encap(&mut self, o: &BBox) {
        if o.x0 < self.x0 { self.x0 = o.x0; }
        if o.y0 < self.y0 { self.y0 = o.y0; }
        if o.z0 < self.z0 { self.z0 = o.z0; }
        if o.x1 > self.x1 { self.x1 = o.x1; }
        if o.y1 > self.y1 { self.y1 = o.y1; }
        if o.z1 > self.z1 { self.z1 = o.z1; }
    }
}

#[derive(Clone, Copy)]
struct Piece {
    kind: i32,
    name: i32,
    ty: i32,
    frame: i32, // 0 template rotation, 1 legacy direction
    rot: i32,   // frame 0: 0..3 clockwise; frame 1: 0 N, 1 E, 2 S, 3 W
    depth: i32,
    bb: BBox,
    f0: i32,
    f1: i32,
    f2: i32,
    blocks: i32,
}

impl Piece {
    fn new(ty: i32, kind: i32, name: &str, frame: i32, rot: i32, depth: i32, bb: BBox) -> Piece {
        Piece {
            kind,
            name: unsafe { find_str_local(name) },
            ty,
            frame,
            rot,
            depth,
            bb,
            f0: 0,
            f1: 0,
            f2: 0,
            blocks: 0,
        }
    }
}

// template-frame piece at world position (px, py, pz) with local size (w,h,d)
#[allow(clippy::too_many_arguments)]
fn tpiece(ty: i32, kind: i32, name: &str, rot: i32, depth: i32, px: i32, py: i32, pz: i32, w: i32, h: i32, d: i32) -> Piece {
    let r = rot & 3;
    let (xs, zs) = if r == 0 || r == 2 { (w, d) } else { (d, w) };
    let bb = BBox::new(px, py, pz, px + xs - 1, py + h - 1, pz + zs - 1);
    Piece::new(ty, kind, name, 0, r, depth, bb)
}

// legacy-frame piece: bbox given in world coordinates, local dims (w,h,d)
#[allow(clippy::too_many_arguments)]
fn lpiece(ty: i32, kind: i32, name: &str, ori: i32, depth: i32, bb: BBox, w: i32, h: i32, d: i32) -> Piece {
    let mut p = Piece::new(ty, kind, name, 1, ori, depth, bb);
    p.f2 = (w << 16) | (h << 8) | d; // keep local dims for factory use
    p
}

// vanilla BoundingBox.orientBox
#[allow(clippy::too_many_arguments)]
fn orient_box(fx: i32, fy: i32, fz: i32, ox: i32, oy: i32, oz: i32, w: i32, h: i32, d: i32, dir: i32) -> BBox {
    match dir {
        N_DIR => BBox::new(fx + ox, fy + oy, fz - d + 1 + oz, fx + ox + w - 1, fy + oy + h - 1, fz + oz),
        S_DIR => BBox::new(fx + ox, fy + oy, fz + oz, fx + ox + w - 1, fy + oy + h - 1, fz + d - 1 + oz),
        W_DIR => BBox::new(fx - d + 1 + oz, fy + oy, fz + ox, fx + oz, fy + oy + h - 1, fz + ox + w - 1),
        _ => BBox::new(fx + oz, fy + oy, fz + ox, fx + d - 1 + oz, fy + oy + h - 1, fz + ox + w - 1),
    }
}

// vanilla StructurePiece.makeBoundingBox
fn make_bbox(x: i32, y: i32, z: i32, dir: i32, w: i32, h: i32, d: i32) -> BBox {
    if dir == N_DIR || dir == S_DIR {
        BBox::new(x, y, z, x + w - 1, y + h - 1, z + d - 1)
    } else {
        BBox::new(x, y, z, x + d - 1, y + h - 1, z + w - 1)
    }
}

struct StartBuild {
    ty: i32,
    bb: BBox,
    pieces: Vec<Piece>,
}

// ---------------------------------------------------------------------------
// table loading helpers
// ---------------------------------------------------------------------------
unsafe fn rd_u32(p: usize) -> u32 {
    core::ptr::read_unaligned(p as *const u32).to_le()
}
unsafe fn rd_i32(p: usize) -> i32 {
    core::ptr::read_unaligned(p as *const i32).to_le()
}
unsafe fn find_str_local(s: &str) -> i32 {
    let mut i = 0;
    while i < S2_N_STR {
        let k = i as usize;
        if S2_STR_LEN[k] == s.len() {
            let mut ok = true;
            let mut j = 0;
            while j < s.len() {
                if *(S2_TBL_PTR as *const u8).add(S2_STR_OFF[k] + j) != s.as_bytes()[j] {
                    ok = false;
                    break;
                }
                j += 1;
            }
            if ok {
                return i;
            }
        }
        i += 1;
    }
    -1
}
unsafe fn str_is(i: i32, s: &str) -> bool {
    if i < 0 || i >= S2_N_STR {
        return false;
    }
    let k = i as usize;
    if S2_STR_LEN[k] != s.len() {
        return false;
    }
    let mut j = 0;
    while j < s.len() {
        if *(S2_TBL_PTR as *const u8).add(S2_STR_OFF[k] + j) != s.as_bytes()[j] {
            return false;
        }
        j += 1;
    }
    true
}
unsafe fn tag_has(tag: usize, biome: i32) -> bool {
    if tag >= MAX_TAGS {
        return false;
    }
    let off = S2_TAG_OFF[tag];
    let cnt = S2_TAG_CNT[tag];
    let mut i = 0;
    while i < cnt {
        if S2_TAG_MEM[(off + i) as usize] == biome {
            return true;
        }
        i += 1;
    }
    false
}
unsafe fn air() -> i32 {
    0
}
unsafe fn cave_air() -> i32 {
    S2_SCALAR[SC_CAVE_AIR]
}
unsafe fn is_air_state(s: i32) -> bool {
    s == 0 || s == S2_SCALAR[SC_CAVE_AIR]
}

// ---------------------------------------------------------------------------
// caches and host data requests
// ---------------------------------------------------------------------------
fn mix64(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
    z ^ (z >> 31)
}
fn hkey(a: i32, b: i32, c: i32) -> usize {
    let v = ((a as i64 as u64) << 32) ^ ((b as i64 as u64) << 16) ^ (c as i64 as u64);
    (mix64(v.wrapping_mul(0x9E3779B97F4A7C15)) as usize)
}
fn hkey2(a: i32, b: i32) -> usize {
    let v = ((a as i64 as u64) << 32) ^ (b as i64 as u64);
    (mix64(v.wrapping_mul(0x9E3779B97F4A7C15)) as usize)
}

unsafe fn set_req(ctx: i32, kind: i32, cx: i32, cz: i32, a: i32) {
    S2_REQ_CTX = ctx;
    S2_REQ_KIND = kind;
    S2_REQ_CX = cx;
    S2_REQ_CZ = cz;
    S2_REQ_A = a;
}

unsafe fn bc_get(ctx: i32, cx: i32, cz: i32, qy: i32) -> Option<i32> {
    let base = ctx as usize * BC_N;
    let mut h = hkey(cx, cz, qy) % BC_N;
    let mut n = 0;
    while n < BC_N {
        let i = base + h;
        if S2_BC_USED[i] == 0 {
            return None;
        }
        if S2_BC_CX[i] == cx && S2_BC_CZ[i] == cz && S2_BC_QY[i] == qy {
            return Some(S2_BC_VAL[i]);
        }
        h = (h + 1) % BC_N;
        n += 1;
    }
    None
}
unsafe fn bc_put(ctx: i32, cx: i32, cz: i32, qy: i32, val: i32) {
    let base = ctx as usize * BC_N;
    let start = hkey(cx, cz, qy) % BC_N;
    let mut h = start;
    let mut n = 0;
    while n < BC_N {
        let i = base + h;
        if S2_BC_USED[i] == 0 || (S2_BC_CX[i] == cx && S2_BC_CZ[i] == cz && S2_BC_QY[i] == qy) {
            S2_BC_USED[i] = 1;
            S2_BC_CX[i] = cx;
            S2_BC_CZ[i] = cz;
            S2_BC_QY[i] = qy;
            S2_BC_VAL[i] = val;
            return;
        }
        h = (h + 1) % BC_N;
        n += 1;
    }
    let i = base + start;
    S2_BC_USED[i] = 1;
    S2_BC_CX[i] = cx;
    S2_BC_CZ[i] = cz;
    S2_BC_QY[i] = qy;
    S2_BC_VAL[i] = val;
}
unsafe fn bp_get(ctx: i32, qx: i32, qy: i32, qz: i32) -> Option<i32> {
    let base = ctx as usize * BP_N;
    let mut h = hkey(qx, qy, qz) % BP_N;
    let mut n = 0;
    while n < BP_N {
        let i = base + h;
        if S2_BP_USED[i] == 0 {
            return None;
        }
        if S2_BP_QX[i] == qx && S2_BP_QY[i] == qy && S2_BP_QZ[i] == qz {
            return Some(S2_BP_VAL[i]);
        }
        h = (h + 1) % BP_N;
        n += 1;
    }
    None
}
unsafe fn bp_put(ctx: i32, qx: i32, qy: i32, qz: i32, val: i32) {
    let base = ctx as usize * BP_N;
    let start = hkey(qx, qy, qz) % BP_N;
    let mut h = start;
    let mut n = 0;
    while n < BP_N {
        let i = base + h;
        if S2_BP_USED[i] == 0 || (S2_BP_QX[i] == qx && S2_BP_QY[i] == qy && S2_BP_QZ[i] == qz) {
            S2_BP_USED[i] = 1;
            S2_BP_QX[i] = qx;
            S2_BP_QY[i] = qy;
            S2_BP_QZ[i] = qz;
            S2_BP_VAL[i] = val;
            return;
        }
        h = (h + 1) % BP_N;
        n += 1;
    }
    let i = base + start;
    S2_BP_USED[i] = 1;
    S2_BP_QX[i] = qx;
    S2_BP_QY[i] = qy;
    S2_BP_QZ[i] = qz;
    S2_BP_VAL[i] = val;
}
unsafe fn h_get(ctx: i32, cx: i32, cz: i32, mode: i32) -> Option<i32> {
    let base = ctx as usize * H_N;
    let mut h = hkey(cx, cz, mode) % H_N;
    let mut n = 0;
    while n < H_N {
        let i = base + h;
        if S2_H_USED[i] == 0 {
            return None;
        }
        if S2_H_CX[i] == cx && S2_H_CZ[i] == cz && S2_H_MODE[i] == mode {
            return Some(i as i32);
        }
        h = (h + 1) % H_N;
        n += 1;
    }
    None
}
unsafe fn h_put(ctx: i32, cx: i32, cz: i32, mode: i32) -> i32 {
    let base = ctx as usize * H_N;
    let start = hkey(cx, cz, mode) % H_N;
    let mut h = start;
    let mut n = 0;
    while n < H_N {
        let i = base + h;
        if S2_H_USED[i] == 0 || (S2_H_CX[i] == cx && S2_H_CZ[i] == cz && S2_H_MODE[i] == mode) {
            S2_H_USED[i] = 1;
            S2_H_CX[i] = cx;
            S2_H_CZ[i] = cz;
            S2_H_MODE[i] = mode;
            let mut k = 0;
            let f = i as usize;
            while k < 256 {
                S2_H_VAL[f][k] = S2_IN_BUF[k] as i16;
                k += 1;
            }
            return i as i32;
        }
        h = (h + 1) % H_N;
        n += 1;
    }
    let i = base + start;
    S2_H_USED[i] = 1;
    S2_H_CX[i] = cx;
    S2_H_CZ[i] = cz;
    S2_H_MODE[i] = mode;
    let mut k = 0;
    let f = i as usize;
    while k < 256 {
        S2_H_VAL[f][k] = S2_IN_BUF[k] as i16;
        k += 1;
    }
    i as i32
}
unsafe fn rsq_find(ctx: i32, rx: i32, rz: i32) -> i32 {
    let base = ctx as usize * RSQ_N;
    let mut i = 0;
    while i < RSQ_N {
        let s = base + i;
        if S2_RSQ_USED[s] != 0 && S2_RSQ_RX[s] == rx && S2_RSQ_RZ[s] == rz {
            return s as i32;
        }
        i += 1;
    }
    -1
}
unsafe fn rsq_put(ctx: i32, rx: i32, rz: i32) -> i32 {
    let base = ctx as usize * RSQ_N;
    let mut slot = base;
    let mut i = 0;
    while i < RSQ_N {
        let s = base + i;
        if S2_RSQ_USED[s] == 0 {
            slot = s;
            break;
        }
        i += 1;
    }
    S2_RSQ_USED[slot] = 1;
    S2_RSQ_RX[slot] = rx;
    S2_RSQ_RZ[slot] = rz;
    let mut k = 0;
    while k < RSQ_LEN {
        S2_RSQ_DATA[slot][k] = S2_IN_BUF[k];
        k += 1;
    }
    slot as i32
}

// fetch helpers: return None after setting the pending request
unsafe fn get_biome_chunk(ctx: i32, cx: i32, cz: i32, qy: i32) -> Option<i32> {
    if let Some(v) = bc_get(ctx, cx, cz, qy) {
        return Some(v);
    }
    set_req(ctx, 1, cx, cz, qy);
    None
}
unsafe fn get_heights(ctx: i32, cx: i32, cz: i32, mode: i32) -> Option<i32> {
    if let Some(v) = h_get(ctx, cx, cz, mode) {
        return Some(v);
    }
    set_req(ctx, 2, cx, cz, mode);
    None
}
unsafe fn get_biome_point(ctx: i32, qx: i32, qy: i32, qz: i32) -> Option<i32> {
    if let Some(v) = bp_get(ctx, qx, qy, qz) {
        return Some(v);
    }
    set_req(ctx, 3, qx, qz, qy);
    None
}
unsafe fn height_of(hidx: i32, lx: i32, lz: i32) -> i32 {
    S2_H_VAL[hidx as usize][(lz * 16 + lx) as usize] as i32
}

// ---------------------------------------------------------------------------
// chunk -> starts cache
// ---------------------------------------------------------------------------
unsafe fn ch_find(ctx: i32, cx: i32, cz: i32) -> i32 {
    let base = ctx as usize * CH_N;
    let mut h = hkey2(cx, cz) % CH_N;
    let mut n = 0;
    while n < CH_N {
        let i = base + h;
        if S2_CH_USED[i] == 0 {
            return -1;
        }
        if S2_CH_CX[i] == cx && S2_CH_CZ[i] == cz {
            return i as i32;
        }
        h = (h + 1) % CH_N;
        n += 1;
    }
    -1
}
unsafe fn ch_insert(ctx: i32, cx: i32, cz: i32, first: i32, cnt: i32) {
    let base = ctx as usize * CH_N;
    let start = hkey2(cx, cz) % CH_N;
    let mut h = start;
    let mut n = 0;
    while n < CH_N {
        let i = base + h;
        if S2_CH_USED[i] == 0 || (S2_CH_CX[i] == cx && S2_CH_CZ[i] == cz) {
            if S2_CH_USED[i] == 0 {
                S2_CH_COUNT[ctx as usize] += 1;
            }
            S2_CH_USED[i] = 1;
            S2_CH_CX[i] = cx;
            S2_CH_CZ[i] = cz;
            S2_CH_FIRST[i] = first;
            S2_CH_CNT[i] = cnt;
            return;
        }
        h = (h + 1) % CH_N;
        n += 1;
    }
    let i = base + start;
    S2_CH_USED[i] = 1;
    S2_CH_CX[i] = cx;
    S2_CH_CZ[i] = cz;
    S2_CH_FIRST[i] = first;
    S2_CH_CNT[i] = cnt;
}

unsafe fn reset_ctx(ctx: i32) {
    if ctx < 0 || ctx as usize >= S2_MAX_CTX {
        return;
    }
    let c = ctx as usize;
    S2_START_COUNT[c] = 0;
    S2_PIECE_COUNT[c] = 0;
    S2_CH_COUNT[c] = 0;
    let mut i = 0;
    while i < CH_N {
        S2_CH_USED[c * CH_N + i] = 0;
        i += 1;
    }
    let mut i = 0;
    while i < BC_N {
        S2_BC_USED[c * BC_N + i] = 0;
        i += 1;
    }
    let mut i = 0;
    while i < BP_N {
        S2_BP_USED[c * BP_N + i] = 0;
        i += 1;
    }
    let mut i = 0;
    while i < H_N {
        S2_H_USED[c * H_N + i] = 0;
        i += 1;
    }
    let mut i = 0;
    while i < RSQ_N {
        S2_RSQ_USED[c * RSQ_N + i] = 0;
        i += 1;
    }
    let mut i = 0;
    while i < NRING {
        S2_RING_DONE[c * NRING + i] = 0;
        i += 1;
    }
    let mut i = 0;
    while i < OUT_SIZE {
        S2_OUT[c * OUT_SIZE + i] = 0;
        i += 1;
    }
}

// ---------------------------------------------------------------------------
// placement (structure sets)
// ---------------------------------------------------------------------------
unsafe fn potential_chunk(spacing: i32, separation: i32, salt: i32, triangular: bool, cx: i32, cz: i32) -> (i32, i32) {
    let rx = fldiv(cx, spacing);
    let rz = fldiv(cz, spacing);
    let mut r = JR::new();
    let sv = (rx as i64 as u64)
        .wrapping_mul(341873128712)
        .wrapping_add((rz as i64 as u64).wrapping_mul(132897987541))
        .wrapping_add(S2_SEED)
        .wrapping_add(salt as i64 as u64);
    r.set_seed(sv);
    let range = spacing - separation;
    let ox = if triangular {
        (r.next_int(range) + r.next_int(range)) / 2
    } else {
        r.next_int(range)
    };
    let oz = if triangular {
        (r.next_int(range) + r.next_int(range)) / 2
    } else {
        r.next_int(range)
    };
    (rx * spacing + ox, rz * spacing + oz)
}

unsafe fn compute_rings() {
    let mut r = JR::new();
    r.set_seed(S2_SEED);
    let mut angle = r.next_double() * std::f64::consts::PI * 2.0;
    let mut in_circle = 0;
    let mut circle = 0;
    let mut spread = 3;
    let count = NRING as i32;
    let distance = 32.0f64;
    let mut i = 0;
    while i < count {
        let dist = 4.0 * distance + distance * (circle as f64) * 6.0
            + (r.next_double() - 0.5) * (distance * 2.5);
        let x = (angle.cos() * dist + 0.5).floor() as i32;
        let z = (angle.sin() * dist + 0.5).floor() as i32;
        S2_RING_X[i as usize] = x;
        S2_RING_Z[i as usize] = z;
        S2_RING_RND[i as usize] = r.s;
        angle += std::f64::consts::PI * 2.0 / (spread as f64);
        in_circle += 1;
        if in_circle == spread {
            circle += 1;
            in_circle = 0;
            spread += 2 * spread / (circle + 1);
            let left = count - i;
            if spread > left {
                spread = left;
            }
            angle += r.next_double() * std::f64::consts::PI * 2.0;
        }
        i += 1;
    }
}

// ring search: returns landed chunk. Err(2) = square biome data requested.
unsafe fn ring_result(ctx: i32, i: usize) -> Result<(i32, i32), i32> {
    let idx = ctx as usize * NRING + i;
    if S2_RING_DONE[idx] != 0 {
        return Ok((S2_RING_LX[idx], S2_RING_LZ[idx]));
    }
    let rx = S2_RING_X[i];
    let rz = S2_RING_Z[i];
    let slot = rsq_find(ctx, rx, rz);
    if slot < 0 {
        set_req(ctx, 4, rx, rz, 0);
        return Err(2);
    }
    let cqx = (rx * 16 + 8) >> 2;
    let cqz = (rz * 16 + 8) >> 2;
    let mut rng = JR { s: S2_RING_RND[i] };
    let mut found = 0i32;
    let mut res: Option<(i32, i32)> = None;
    let mut dz = -28;
    while dz <= 28 {
        let mut dx = -28;
        while dx <= 28 {
            let b = S2_RSQ_DATA[slot as usize][((dz + 28) as usize) * RSQ_W + ((dx + 28) as usize)];
            if tag_has(TAG_BIASED, b) {
                if res.is_none() || rng.next_int(found + 1) == 0 {
                    res = Some((cqx + dx, cqz + dz));
                }
                found += 1;
            }
            dx += 1;
        }
        dz += 1;
    }
    let (lx, lz) = match res {
        Some((qx, qz)) => (qx >> 2, qz >> 2),
        None => (rx, rz),
    };
    S2_RING_DONE[idx] = 1;
    S2_RING_LX[idx] = lx;
    S2_RING_LZ[idx] = lz;
    Ok((lx, lz))
}

// ---------------------------------------------------------------------------
// exports: setup / reset / provide
// ---------------------------------------------------------------------------
#[no_mangle]
pub extern "C" fn structures2_setup(ptr: i32, len: i32, seed_lo: i32, seed_hi: i32, dim: i32) -> i32 {
    unsafe {
        S2_READY = false;
        if ptr <= 0 || len < 16 {
            return -1;
        }
        S2_TBL_PTR = ptr as usize;
        if *(S2_TBL_PTR as *const u8) != b'S' || *((S2_TBL_PTR + 1) as *const u8) != b'2'
            || *((S2_TBL_PTR + 2) as *const u8) != b'S' || *((S2_TBL_PTR + 3) as *const u8) != b'T'
        {
            return -2;
        }
        let mut p = S2_TBL_PTR + 4;
        if rd_u32(p) != 1 {
            return -3;
        }
        p += 4;
        if rd_u32(p) as usize != SC_N {
            return -4;
        }
        p += 4;
        let mut i = 0;
        while i < SC_N {
            S2_SCALAR[i] = rd_i32(p);
            p += 4;
            i += 1;
        }
        if rd_u32(p) as usize != STAIR_N {
            return -5;
        }
        p += 4;
        let mut i = 0;
        while i < STAIR_N * 4 {
            S2_STAIR[i] = rd_i32(p);
            p += 4;
            i += 1;
        }
        if rd_u32(p) as usize != FENCE_N {
            return -6;
        }
        p += 4;
        let mut i = 0;
        while i < FENCE_N * 16 {
            S2_FENCE[i] = rd_i32(p);
            p += 4;
            i += 1;
        }
        if rd_u32(p) as usize != DOOR_N {
            return -7;
        }
        p += 4;
        let mut i = 0;
        while i < DOOR_N * 8 {
            S2_DOOR[i] = rd_i32(p);
            p += 4;
            i += 1;
        }
        if rd_u32(p) as usize != FRAME_N {
            return -8;
        }
        p += 4;
        let mut i = 0;
        while i < FRAME_N * 8 {
            S2_FRAME_S[i] = rd_i32(p);
            p += 4;
            i += 1;
        }
        if rd_u32(p) as usize != TORCH_N {
            return -9;
        }
        p += 4;
        let mut i = 0;
        while i < TORCH_N * 4 {
            S2_TORCH[i] = rd_i32(p);
            p += 4;
            i += 1;
        }
        let ns = rd_u32(p) as usize;
        p += 4;
        if ns > MAX_STR {
            return -10;
        }
        S2_N_STR = ns as i32;
        let mut k = 0;
        while k < ns {
            let l = rd_u32(p) as usize;
            p += 4;
            S2_STR_OFF[k] = p - S2_TBL_PTR;
            S2_STR_LEN[k] = l;
            p += l;
            k += 1;
        }
        let nt = rd_u32(p) as usize;
        p += 4;
        if nt > MAX_TAGS {
            return -11;
        }
        let mut i = 0;
        while i < MAX_TAGS {
            S2_TAG_STR[i] = 0;
            i += 1;
        }
        let mut total = 0usize;
        let mut k = 0;
        while k < nt {
            S2_TAG_STR[k] = rd_i32(p);
            p += 4;
            let cnt = rd_i32(p);
            p += 4;
            S2_TAG_OFF[k] = total as i32;
            S2_TAG_CNT[k] = cnt;
            if total + cnt as usize > MAX_TAG_MEM {
                return -12;
            }
            let mut j = 0;
            while j < cnt {
                S2_TAG_MEM[total] = rd_i32(p);
                p += 4;
                total += 1;
                j += 1;
            }
            k += 1;
        }
        S2_SEED = ((seed_hi as u32 as u64) << 32) | (seed_lo as u32 as u64);
        S2_DIM = dim;
        compute_rings();
        let mut c = 0;
        while c < S2_MAX_CTX {
            reset_ctx(c as i32);
            c += 1;
        }
        S2_REQ_KIND = 0;
        S2_READY = true;
        0
    }
}

#[no_mangle]
pub extern "C" fn structures2_reset(ctx: i32) {
    unsafe {
        reset_ctx(ctx);
    }
}

#[no_mangle]
pub extern "C" fn structures2_scratch_ptr() -> i32 {
    unsafe { S2_IN_BUF.as_ptr() as i32 }
}
#[no_mangle]
pub extern "C" fn structures2_req_kind() -> i32 {
    unsafe { S2_REQ_KIND }
}
#[no_mangle]
pub extern "C" fn structures2_req_cx() -> i32 {
    unsafe { S2_REQ_CX }
}
#[no_mangle]
pub extern "C" fn structures2_req_cz() -> i32 {
    unsafe { S2_REQ_CZ }
}
#[no_mangle]
pub extern "C" fn structures2_req_a() -> i32 {
    unsafe { S2_REQ_A }
}
#[no_mangle]
pub extern "C" fn structures2_req_ctx() -> i32 {
    unsafe { S2_REQ_CTX }
}

#[no_mangle]
pub extern "C" fn structures2_provide() -> i32 {
    unsafe {
        if !S2_READY || S2_REQ_KIND == 0 {
            return -1;
        }
        match S2_REQ_KIND {
            1 => bc_put(S2_REQ_CTX, S2_REQ_CX, S2_REQ_CZ, S2_REQ_A, S2_IN_BUF[0]),
            2 => {
                h_put(S2_REQ_CTX, S2_REQ_CX, S2_REQ_CZ, S2_REQ_A);
            }
            3 => bp_put(S2_REQ_CTX, S2_REQ_CX, S2_REQ_A, S2_REQ_CZ, S2_IN_BUF[0]),
            4 => {
                rsq_put(S2_REQ_CTX, S2_REQ_CX, S2_REQ_CZ);
            }
            _ => return -2,
        }
        S2_REQ_KIND = 0;
        0
    }
}

// ---------------------------------------------------------------------------
// rendering context helpers
// ---------------------------------------------------------------------------
struct RC {
    ctx: i32,
    p: Piece,
    clip: BBox,
    count_only: bool,
    rng: JR,
    w: i32,
    h: i32,
    d: i32,
    count: i32,
    out_is_chunk: bool,
}

impl RC {
    unsafe fn new(ctx: i32, p: Piece, clip: BBox, count_only: bool) -> RC {
        let h = p.bb.yspan();
        let (w, d) = if p.frame == 1 {
            if p.rot == N_DIR || p.rot == S_DIR {
                (p.bb.xspan(), p.bb.zspan())
            } else {
                (p.bb.zspan(), p.bb.xspan())
            }
        } else if p.rot & 3 == 0 || p.rot & 3 == 2 {
            (p.bb.xspan(), p.bb.zspan())
        } else {
            (p.bb.zspan(), p.bb.xspan())
        };
        let sd = mix64(
            S2_SEED
                ^ (p.bb.x0 as i64 as u64).wrapping_mul(0x9E3779B97F4A7C15)
                ^ (p.bb.y0 as i64 as u64).wrapping_mul(0xC2B2AE3D27D4EB4F)
                ^ (p.bb.z0 as i64 as u64).wrapping_mul(0x165667B19E3779F9)
                ^ ((p.kind as u64) << 40)
                ^ ((p.rot as u64) << 32)
                ^ (p.ty as u64),
        );
        let mut rng = JR::new();
        rng.set_seed(sd);
        RC {
            ctx,
            p,
            clip,
            count_only,
            rng,
            w,
            h,
            d,
            count: 0,
            out_is_chunk: !count_only,
        }
    }
    fn l2w(&self, x: i32, z: i32) -> (i32, i32) {
        let b = self.p.bb;
        if self.p.frame == 1 {
            match self.p.rot {
                N_DIR => (b.x0 + x, b.z1 - z),
                E_DIR => (b.x0 + z, b.z0 + x),
                S_DIR => (b.x0 + x, b.z0 + z),
                _ => (b.x1 - z, b.z0 + x),
            }
        } else {
            match self.p.rot & 3 {
                0 => (b.x0 + x, b.z0 + z),
                1 => (b.x0 + (self.d - 1 - z), b.z0 + x),
                2 => (b.x0 + (self.w - 1 - x), b.z0 + (self.d - 1 - z)),
                _ => (b.x0 + z, b.z0 + (self.w - 1 - x)),
            }
        }
    }
    fn map_dir(&self, f: i32) -> i32 {
        let f = f & 3;
        if self.p.frame == 1 {
            match self.p.rot {
                N_DIR => f ^ 2,
                E_DIR => 3 - f,
                S_DIR => f,
                _ => (f + 1) & 3,
            }
        } else {
            (f + self.p.rot) & 3
        }
    }
    fn map_mask(&self, m: i32) -> i32 {
        let mut out = 0;
        let mut f = 0;
        while f < 4 {
            if m & (1 << f) != 0 {
                out |= 1 << self.map_dir(f);
            }
            f += 1;
        }
        out
    }
    fn emit(&mut self, x: i32, y: i32, z: i32, state: i32) {
        let (wx, wz) = self.l2w(x, z);
        let wy = self.p.bb.y0 + y;
        if !self.clip.inside(wx, wy, wz) {
            return;
        }
        unsafe {
            let air = is_air_state(state);
            if self.count_only {
                if !air {
                    self.count += 1;
                }
            } else {
                let lx = wx - self.clip.x0;
                let lz = wz - self.clip.z0;
                let ly = wy - S2_MIN_Y;
                if lx < 0 || lx > 15 || lz < 0 || lz > 15 || ly < 0 || ly >= S2_HEIGHT {
                    return;
                }
                let idx = ((ly as usize) * 16 + lz as usize) * 16 + lx as usize;
                let oi = self.ctx as usize * OUT_SIZE + idx;
                S2_OUT[oi] = state as u16;
            }
        }
    }
    fn cur(&self, x: i32, y: i32, z: i32) -> i32 {
        if !self.out_is_chunk {
            return 0;
        }
        let (wx, wz) = self.l2w(x, z);
        let wy = self.p.bb.y0 + y;
        if !self.clip.inside(wx, wy, wz) {
            return 0;
        }
        let lx = wx - self.clip.x0;
        let lz = wz - self.clip.z0;
        let ly = wy - S2_MIN_Y;
        if lx < 0 || lx > 15 || lz < 0 || lz > 15 || ly < 0 || ly >= S2_HEIGHT {
            return 0;
        }
        unsafe {
            let idx = ((ly as usize) * 16 + lz as usize) * 16 + lx as usize;
            S2_OUT[self.ctx as usize * OUT_SIZE + idx] as i32
        }
    }
    fn put(&mut self, state: i32, x: i32, y: i32, z: i32) {
        self.emit(x, y, z, state);
    }
    fn put_skip_air(&mut self, state: i32, x: i32, y: i32, z: i32) {
        if self.count_only || unsafe { is_air_state(self.cur(x, y, z)) } {
            self.emit(x, y, z, state);
        }
    }
    #[allow(clippy::too_many_arguments)]
    fn fill(&mut self, x0: i32, y0: i32, z0: i32, x1: i32, y1: i32, z1: i32, state: i32) {
        let xa = if x0 <= x1 { x0 } else { x1 };
        let xb = if x0 <= x1 { x1 } else { x0 };
        let ya = if y0 <= y1 { y0 } else { y1 };
        let yb = if y0 <= y1 { y1 } else { y0 };
        let za = if z0 <= z1 { z0 } else { z1 };
        let zb = if z0 <= z1 { z1 } else { z0 };
        let mut y = ya;
        while y <= yb {
            let mut z = za;
            while z <= zb {
                let mut x = xa;
                while x <= xb {
                    self.emit(x, y, z, state);
                    x += 1;
                }
                z += 1;
            }
            y += 1;
        }
    }
    fn stair(&self, fam: usize, facing: i32) -> i32 {
        unsafe { S2_STAIR[fam * 4 + (self.map_dir(facing) as usize)] }
    }
    fn fence(&self, fam: usize, mask: i32) -> i32 {
        unsafe { S2_FENCE[fam * 16 + (self.map_mask(mask) as usize)] }
    }
    fn door(&self, fam: usize, facing: i32, upper: bool) -> i32 {
        let h = if upper { 1 } else { 0 };
        unsafe { S2_DOOR[fam * 8 + h * 4 + (self.map_dir(facing) as usize)] }
    }
    fn portal_frame(&self, facing: i32, eye: bool) -> i32 {
        let e = if eye { 1 } else { 0 };
        unsafe { S2_FRAME_S[e * 4 + (self.map_dir(facing) as usize)] }
    }
    fn wall_torch(&self, facing: i32) -> i32 {
        unsafe { S2_TORCH[self.map_dir(facing) as usize] }
    }
    fn sc(&self, i: usize) -> i32 {
        unsafe { S2_SCALAR[i] }
    }
}

// ---------------------------------------------------------------------------
// Stronghold (piece assembly: StrongholdPieces; geometry from Horizon)
// ---------------------------------------------------------------------------
const SK_START: i32 = 0;
const SK_STRAIGHT: i32 = 1;
const SK_PRISON: i32 = 2;
const SK_LEFT: i32 = 3;
const SK_RIGHT: i32 = 4;
const SK_ROOM: i32 = 5;
const SK_STRAIGHT_STAIRS: i32 = 6;
const SK_STAIRS_DOWN: i32 = 7;
const SK_FIVE: i32 = 8;
const SK_CHEST: i32 = 9;
const SK_LIBRARY: i32 = 10;
const SK_PORTAL: i32 = 11;
const SK_FILLER: i32 = 12;

const FM_N: i32 = 1;
const FM_E: i32 = 2;
const FM_S: i32 = 4;
const FM_W: i32 = 8;

const SEA_OVERWORLD: i32 = 63;
const SEA_NETHER: i32 = 32;

fn sk_offset(kind: i32) -> (i32, i32, i32, i32, i32, i32) {
    // (ox, oy, oz, w, h, d)
    match kind {
        SK_STRAIGHT | SK_CHEST => (-1, -1, 0, 5, 5, 7),
        SK_PRISON => (-1, -1, 0, 9, 5, 11),
        SK_LEFT | SK_RIGHT => (-1, -1, 0, 5, 5, 5),
        SK_ROOM => (-4, -1, 0, 11, 7, 11),
        SK_STRAIGHT_STAIRS => (-1, -7, 0, 5, 11, 8),
        SK_STAIRS_DOWN | SK_START => (-1, -7, 0, 5, 11, 5),
        SK_FIVE => (-4, -3, 0, 10, 9, 11),
        SK_LIBRARY => (-4, -1, 0, 14, 11, 15),
        SK_PORTAL => (-4, -1, 0, 11, 8, 16),
        _ => (-1, -1, 0, 5, 5, 5),
    }
}

fn sk_name(kind: i32) -> &'static str {
    match kind {
        SK_START => "start",
        SK_STRAIGHT => "straight",
        SK_PRISON => "prison_hall",
        SK_LEFT => "left_turn",
        SK_RIGHT => "right_turn",
        SK_ROOM => "room_crossing",
        SK_STRAIGHT_STAIRS => "straight_stairs_down",
        SK_STAIRS_DOWN => "stairs_down",
        SK_FIVE => "five_crossing",
        SK_CHEST => "chest_corridor",
        SK_LIBRARY => "library",
        SK_PORTAL => "portal_room",
        _ => "filler",
    }
}

fn any_collision(pieces: &[Piece], bb: &BBox) -> bool {
    for p in pieces {
        if p.bb.intersects(bb) {
            return true;
        }
    }
    false
}

fn stronghold_create(kind: i32, r: &mut JR, foot: [i32; 3], dir: i32, depth: i32, pieces: &[Piece]) -> Option<Piece> {
    let (ox, oy, oz, w, h0, d) = sk_offset(kind);
    let mut h = h0;
    let mut bb = orient_box(foot[0], foot[1], foot[2], ox, oy, oz, w, h, d, dir);
    let mut ok = bb.y0 > 10 && !any_collision(pieces, &bb);
    if kind == SK_LIBRARY && !ok {
        h = 6;
        bb = orient_box(foot[0], foot[1], foot[2], ox, oy, oz, w, h, d, dir);
        ok = bb.y0 > 10 && !any_collision(pieces, &bb);
    }
    if !ok {
        return None;
    }
    let mut p = lpiece(TY_STRONGHOLD, kind, sk_name(kind), dir, depth, bb, w, h, d);
    let mut door = 0;
    if kind != SK_START {
        let sel = r.next_int(5);
        door = match sel {
            2 => 1,
            3 => 2,
            4 => 3,
            _ => 0,
        };
    }
    p.f0 = door;
    match kind {
        SK_STRAIGHT => {
            let mut f = 0;
            if r.next_int(2) == 0 {
                f |= 1;
            }
            if r.next_int(2) == 0 {
                f |= 2;
            }
            p.f1 = f;
        }
        SK_ROOM => {
            p.f2 = r.next_int(5);
        }
        SK_FIVE => {
            let mut f = 0;
            if r.next_bool() {
                f |= 1;
            }
            if r.next_bool() {
                f |= 2;
            }
            if r.next_bool() {
                f |= 4;
            }
            if r.next_int(3) > 0 {
                f |= 8;
            }
            p.f1 = f;
        }
        _ => {}
    }
    Some(p)
}

fn foot_forward(b: &BBox, ori: i32, xo: i32, yo: i32) -> ([i32; 3], i32) {
    let y = b.y0 + yo;
    match ori {
        N_DIR => ([b.x0 + xo, y, b.z0 - 1], N_DIR),
        S_DIR => ([b.x0 + xo, y, b.z1 + 1], S_DIR),
        W_DIR => ([b.x0 - 1, y, b.z0 + xo], W_DIR),
        _ => ([b.x1 + 1, y, b.z0 + xo], E_DIR),
    }
}

fn foot_side(b: &BBox, ori: i32, right: bool, yo: i32, zo: i32) -> ([i32; 3], i32) {
    let y = b.y0 + yo;
    match ori {
        N_DIR | S_DIR => {
            if !right {
                ([b.x0 - 1, y, b.z0 + zo], W_DIR)
            } else {
                ([b.x1 + 1, y, b.z0 + zo], E_DIR)
            }
        }
        _ => {
            if !right {
                ([b.x0 + zo, y, b.z0 - 1], N_DIR)
            } else {
                ([b.x0 + zo, y, b.z1 + 1], S_DIR)
            }
        }
    }
}

struct StrongholdBuilder {
    pieces: Vec<Piece>,
    weights: Vec<(i32, i32, i32, i32)>, // kind, weight, max, count
    imposed: Option<i32>,
    previous: Option<i32>,
    pending: Vec<usize>,
    portal: bool,
}

impl StrongholdBuilder {
    fn new(start: Piece) -> StrongholdBuilder {
        let mut w = Vec::new();
        w.push((SK_STRAIGHT, 40, 0, 0));
        w.push((SK_PRISON, 5, 5, 0));
        w.push((SK_LEFT, 20, 0, 0));
        w.push((SK_RIGHT, 20, 0, 0));
        w.push((SK_ROOM, 10, 6, 0));
        w.push((SK_STRAIGHT_STAIRS, 5, 5, 0));
        w.push((SK_STAIRS_DOWN, 5, 5, 0));
        w.push((SK_FIVE, 5, 4, 0));
        w.push((SK_CHEST, 5, 4, 0));
        w.push((SK_LIBRARY, 10, 2, 0));
        w.push((SK_PORTAL, 20, 1, 0));
        StrongholdBuilder {
            pieces: vec![start],
            weights: w,
            imposed: None,
            previous: None,
            pending: Vec::new(),
            portal: false,
        }
    }

    fn piece_from_small_door(&mut self, r: &mut JR, foot: [i32; 3], dir: i32, depth: i32) -> Option<Piece> {
        // first available entry check
        let mut any = false;
        for w in &self.weights {
            if w.2 == 0 || w.3 < w.2 {
                any = true;
            }
        }
        if !any {
            return None;
        }
        if let Some(kind) = self.imposed.take() {
            if let Some(p) = stronghold_create(kind, r, foot, dir, depth, &self.pieces) {
                self.previous = Some(kind);
                return Some(p);
            }
        }
        let mut total = 0i32;
        for w in &self.weights {
            if w.2 == 0 || w.3 < w.2 {
                total += w.1;
            }
        }
        if total > 0 {
            let mut attempt = 0;
            while attempt < 5 {
                attempt += 1;
                let mut selection = r.next_int(total);
                let mut chosen: Option<usize> = None;
                for (i, w) in self.weights.iter().enumerate() {
                    selection -= w.1;
                    if selection < 0 {
                        chosen = Some(i);
                        break;
                    }
                }
                let Some(i) = chosen else { break; };
                let (kind, _, max, count) = self.weights[i];
                let mut allowed = max == 0 || count < max;
                if kind == SK_LIBRARY && depth <= 4 {
                    allowed = false;
                }
                if kind == SK_PORTAL && depth <= 5 {
                    allowed = false;
                }
                if self.previous == Some(kind) {
                    allowed = false;
                }
                if !allowed {
                    break;
                }
                if let Some(p) = stronghold_create(kind, r, foot, dir, depth, &self.pieces) {
                    self.weights[i].3 += 1;
                    self.previous = Some(kind);
                    if max != 0 && count + 1 >= max {
                        self.weights.remove(i);
                    }
                    return Some(p);
                }
                break;
            }
        }
        // filler fallback
        let b = orient_box(foot[0], foot[1], foot[2], -1, -1, 0, 5, 5, 4, dir);
        let mut coll: Option<BBox> = None;
        for p in &self.pieces {
            if p.bb.intersects(&b) {
                coll = Some(p.bb);
                break;
            }
        }
        let Some(cb) = coll else { return None; };
        if cb.y0 != b.y0 {
            return None;
        }
        for length in [2, 1] {
            let probe = orient_box(foot[0], foot[1], foot[2], -1, -1, 0, 5, 5, length, dir);
            if !cb.intersects(&probe) {
                let b2 = orient_box(foot[0], foot[1], foot[2], -1, -1, 0, 5, 5, length + 1, dir);
                if b2.y0 <= 1 {
                    return None;
                }
                let val = if dir == N_DIR || dir == S_DIR { b2.zspan() } else { b2.xspan() };
                let mut p = lpiece(TY_STRONGHOLD, SK_FILLER, "filler", dir, depth, b2, 5, 5, val);
                p.f2 = val;
                return Some(p);
            }
        }
        None
    }

    fn add(&mut self, r: &mut JR, foot: [i32; 3], dir: i32, depth: i32) {
        if depth > 50 {
            return;
        }
        let sb = self.pieces[0].bb;
        if (foot[0] - sb.x0).abs() > 112 || (foot[2] - sb.z0).abs() > 112 {
            return;
        }
        if let Some(p) = self.piece_from_small_door(r, foot, dir, depth + 1) {
            self.pieces.push(p);
            self.pending.push(self.pieces.len() - 1);
        }
    }

    fn forward(&mut self, r: &mut JR, i: usize, xo: i32, yo: i32) {
        let p = self.pieces[i];
        let (foot, dir) = foot_forward(&p.bb, p.rot, xo, yo);
        self.add(r, foot, dir, p.depth);
    }
    fn side(&mut self, r: &mut JR, i: usize, right: bool, yo: i32, zo: i32) {
        let p = self.pieces[i];
        let (foot, dir) = foot_side(&p.bb, p.rot, right, yo, zo);
        self.add(r, foot, dir, p.depth);
    }

    fn add_children(&mut self, r: &mut JR, i: usize) {
        let p = self.pieces[i];
        let kind = p.kind;
        let ori = p.rot;
        let flags = p.f1;
        let north_or_east = ori == N_DIR || ori == E_DIR;
        match kind {
            SK_START | SK_STAIRS_DOWN => {
                if kind == SK_START {
                    self.imposed = Some(SK_FIVE);
                }
                self.forward(r, i, 1, 1);
            }
            SK_CHEST | SK_PRISON | SK_STRAIGHT_STAIRS => self.forward(r, i, 1, 1),
            SK_STRAIGHT => {
                self.forward(r, i, 1, 1);
                if flags & 1 != 0 {
                    self.side(r, i, false, 1, 2);
                }
                if flags & 2 != 0 {
                    self.side(r, i, true, 1, 2);
                }
            }
            SK_FIVE => {
                let (a, b) = if ori == W_DIR || ori == N_DIR { (5, 3) } else { (3, 5) };
                self.forward(r, i, 5, 1);
                if flags & 1 != 0 {
                    self.side(r, i, false, a, 1);
                }
                if flags & 2 != 0 {
                    self.side(r, i, false, b, 7);
                }
                if flags & 4 != 0 {
                    self.side(r, i, true, a, 1);
                }
                if flags & 8 != 0 {
                    self.side(r, i, true, b, 7);
                }
            }
            SK_LEFT => self.side(r, i, !north_or_east, 1, 1),
            SK_RIGHT => self.side(r, i, north_or_east, 1, 1),
            SK_ROOM => {
                self.forward(r, i, 4, 1);
                self.side(r, i, false, 1, 4);
                self.side(r, i, true, 1, 4);
            }
            SK_PORTAL => self.portal = true,
            _ => {}
        }
    }
}

unsafe fn gen_stronghold(ctx: i32, cx: i32, cz: i32) -> Result<Option<StartBuild>, i32> {
    let _ = ctx;
    let mut tries: u64 = 0;
    loop {
        if tries > 2000 {
            return Ok(None);
        }
        let mut r = JR::new();
        r.set_large_feature_seed(S2_SEED.wrapping_add(tries), cx, cz);
        tries += 1;
        let dir = r.next_int(4);
        let bb = make_bbox(cx * 16 + 2, 64, cz * 16 + 2, dir, 5, 11, 5);
        let start = lpiece(TY_STRONGHOLD, SK_START, "start", dir, 0, bb, 5, 11, 5);
        let mut b = StrongholdBuilder::new(start);
        b.add_children(&mut r, 0);
        while !b.pending.is_empty() {
            let idx = r.next_int(b.pending.len() as i32);
            if idx < 0 || idx as usize >= b.pending.len() {
                break;
            }
            let next = b.pending.remove(idx as usize);
            b.add_children(&mut r, next);
        }
        let mut all = b.pieces[0].bb;
        let mut i = 1;
        while i < b.pieces.len() {
            all.encap(&b.pieces[i].bb);
            i += 1;
        }
        let max = SEA_OVERWORLD - 10;
        let mut y1 = all.yspan() + S2_MIN_Y + 1;
        if y1 < max {
            y1 += r.next_int(max - y1);
        }
        let dy = y1 - all.y1;
        for p in b.pieces.iter_mut() {
            p.bb.move_by(0, dy, 0);
        }
        if b.portal {
            let mut sb = BBox::new(b.pieces[0].bb.x0, b.pieces[0].bb.y0, b.pieces[0].bb.z0, b.pieces[0].bb.x1, b.pieces[0].bb.y1, b.pieces[0].bb.z1);
            let mut i = 1;
            while i < b.pieces.len() {
                sb.encap(&b.pieces[i].bb);
                i += 1;
            }
            return Ok(Some(StartBuild {
                ty: TY_STRONGHOLD,
                bb: sb,
                pieces: b.pieces,
            }));
        }
    }
}

// ---- stronghold block geometry --------------------------------------------
unsafe fn sh_smooth(rc: &mut RC) -> i32 {
    let f = rc.rng.next_float();
    let st = if f < 0.2 {
        rc.sc(SC_CRACKED_STONE_BRICKS)
    } else if f < 0.5 {
        rc.sc(SC_MOSSY_STONE_BRICKS)
    } else if f < 0.55 {
        rc.sc(SC_INFESTED_STONE_BRICKS)
    } else {
        rc.sc(SC_STONE_BRICKS)
    };
    st
}

unsafe fn sh_smooth_box(rc: &mut RC, x0: i32, y0: i32, z0: i32, x1: i32, y1: i32, z1: i32, skip_air: bool) {
    let xa = if x0 <= x1 { x0 } else { x1 };
    let xb = if x0 <= x1 { x1 } else { x0 };
    let ya = if y0 <= y1 { y0 } else { y1 };
    let yb = if y0 <= y1 { y1 } else { y0 };
    let za = if z0 <= z1 { z0 } else { z1 };
    let zb = if z0 <= z1 { z1 } else { z0 };
    let mut y = ya;
    while y <= yb {
        let mut z = za;
        while z <= zb {
            let mut x = xa;
            while x <= xb {
                let edge = x == xa || x == xb || y == ya || y == yb || z == za || z == zb;
                if edge {
                    let st = sh_smooth(rc);
                    if skip_air {
                        rc.put_skip_air(st, x, y, z);
                    } else {
                        rc.emit(x, y, z, st);
                    }
                } else if skip_air {
                    rc.put_skip_air(cave_air(), x, y, z);
                } else {
                    rc.emit(x, y, z, cave_air());
                }
                x += 1;
            }
            z += 1;
        }
        y += 1;
    }
}

unsafe fn sh_small_door(rc: &mut RC, door: i32, x: i32, y: i32, z: i32) {
    match door {
        0 => rc.fill(x, y, z, x + 2, y + 2, z, cave_air()),
        1 | 3 => {
            let b = rc.sc(SC_STONE_BRICKS);
            let frame = [(0, 0), (0, 1), (0, 2), (1, 2), (2, 2), (2, 1), (2, 0)];
            let mut i = 0;
            while i < frame.len() {
                rc.put(b, x + frame[i].0, y + frame[i].1, z);
                i += 1;
            }
            let fam = if door == 1 { DF_OAK } else { DF_IRON };
            rc.put(rc.door(fam, S_DIR, false), x + 1, y, z);
            rc.put(rc.door(fam, S_DIR, true), x + 1, y + 1, z);
        }
        _ => {
            let bars = FF_IRON_BARS;
            let mw = FM_W;
            let me = FM_E;
            let mut i = 0;
            while i < 2 {
                let st = rc.fence(bars, mw);
                rc.put(st, x, y + i, z);
                i += 1;
            }
            let top = rc.fence(bars, me | mw);
            rc.put(top, x, y + 2, z);
            rc.put(top, x + 1, y + 2, z);
            rc.put(top, x + 2, y + 2, z);
            let e = rc.fence(bars, me);
            rc.put(e, x + 2, y + 1, z);
            rc.put(e, x + 2, y, z);
        }
    }
}

unsafe fn sh_maybe_torch(rc: &mut RC, prob: f64, facing: i32, x: i32, y: i32, z: i32) {
    if rc.rng.next_float() < prob {
        let st = rc.wall_torch(facing);
        rc.put(st, x, y, z);
    }
}

unsafe fn render_stronghold(rc: &mut RC) {
    let kind = rc.p.kind;
    let door = rc.p.f0;
    let flags = rc.p.f1;
    match kind {
        SK_STRAIGHT => {
            sh_smooth_box(rc, 0, 0, 0, 4, 4, 6, true);
            sh_small_door(rc, door, 1, 1, 0);
            sh_small_door(rc, 0, 1, 1, 6);
            sh_maybe_torch(rc, 0.1, E_DIR, 1, 2, 1);
            sh_maybe_torch(rc, 0.1, E_DIR, 1, 2, 5);
            sh_maybe_torch(rc, 0.1, W_DIR, 3, 2, 1);
            sh_maybe_torch(rc, 0.1, W_DIR, 3, 2, 5);
            if flags & 1 != 0 {
                rc.fill(0, 1, 2, 0, 3, 4, cave_air());
            }
            if flags & 2 != 0 {
                rc.fill(4, 1, 2, 4, 3, 4, cave_air());
            }
        }
        SK_CHEST => {
            sh_smooth_box(rc, 0, 0, 0, 4, 4, 6, true);
            sh_small_door(rc, door, 1, 1, 0);
            sh_small_door(rc, 0, 1, 1, 6);
            let bricks = rc.sc(SC_STONE_BRICKS);
            let slab = rc.sc(SC_STONE_BRICK_SLAB);
            rc.fill(3, 1, 2, 3, 1, 4, bricks);
            let pts = [(3, 1, 1), (3, 1, 5), (3, 2, 2), (3, 2, 4), (2, 1, 2), (2, 1, 3), (2, 1, 4)];
            let mut i = 0;
            while i < pts.len() {
                rc.put(slab, pts[i].0, pts[i].1, pts[i].2);
                i += 1;
            }
            let chest = rc.sc(SC_CHEST);
            rc.put(chest, 3, 2, 3);
        }
        SK_PRISON => {
            sh_smooth_box(rc, 0, 0, 0, 8, 4, 10, true);
            sh_small_door(rc, door, 1, 1, 0);
            rc.fill(1, 1, 10, 3, 3, 10, cave_air());
            let zs = [1, 3, 7, 9];
            let mut i = 0;
            while i < zs.len() {
                sh_smooth_box(rc, 4, 1, zs[i], 4, 3, zs[i], false);
                i += 1;
            }
            let bars = FF_IRON_BARS;
            let ns = rc.fence(bars, FM_N | FM_S);
            let nse = rc.fence(bars, FM_N | FM_S | FM_E);
            let we = rc.fence(bars, FM_W | FM_E);
            let mut y = 1;
            while y <= 3 {
                rc.put(ns, 4, y, 4);
                rc.put(ns, 4, y, 6);
                rc.put(nse, 4, y, 5);
                let mut x = 5;
                while x <= 7 {
                    rc.put(we, x, y, 5);
                    x += 1;
                }
                y += 1;
            }
            rc.put(ns, 4, 3, 2);
            rc.put(ns, 4, 3, 8);
            let dzs = [2, 8];
            let mut i = 0;
            while i < dzs.len() {
                rc.put(rc.door(DF_IRON, W_DIR, false), 4, 1, dzs[i]);
                rc.put(rc.door(DF_IRON, W_DIR, true), 4, 2, dzs[i]);
                i += 1;
            }
        }
        SK_LEFT | SK_RIGHT => {
            sh_smooth_box(rc, 0, 0, 0, 4, 4, 4, true);
            sh_small_door(rc, door, 1, 1, 0);
            let north_or_east = rc.p.rot == N_DIR || rc.p.rot == E_DIR;
            let left = kind == SK_LEFT;
            if north_or_east == left {
                rc.fill(0, 1, 1, 0, 3, 3, cave_air());
            } else {
                rc.fill(4, 1, 1, 4, 3, 3, cave_air());
            }
        }
        SK_ROOM => {
            sh_smooth_box(rc, 0, 0, 0, 10, 6, 10, true);
            sh_small_door(rc, door, 4, 1, 0);
            rc.fill(4, 1, 10, 6, 3, 10, cave_air());
            rc.fill(0, 1, 4, 0, 3, 6, cave_air());
            rc.fill(10, 1, 4, 10, 3, 6, cave_air());
            let val = rc.p.f2;
            if val == 1 {
                let bricks = rc.sc(SC_STONE_BRICKS);
                let mut i = 0;
                while i <= 4 {
                    rc.put(bricks, 3, 1, 3 + i);
                    rc.put(bricks, 7, 1, 3 + i);
                    rc.put(bricks, 3 + i, 1, 3);
                    rc.put(bricks, 3 + i, 1, 7);
                    i += 1;
                }
                let mut y = 1;
                while y <= 3 {
                    rc.put(bricks, 5, y, 5);
                    y += 1;
                }
                let water = rc.sc(SC_WATER);
                rc.put(water, 5, 4, 5);
            } else if val == 2 {
                let cob = rc.sc(SC_COBBLESTONE);
                let mut i = 1;
                while i <= 9 {
                    rc.put(cob, 1, 3, i);
                    rc.put(cob, 9, 3, i);
                    rc.put(cob, i, 3, 1);
                    rc.put(cob, i, 3, 9);
                    i += 1;
                }
                let pts = [(5, 1, 4), (5, 1, 6), (5, 3, 4), (5, 3, 6), (4, 1, 5), (6, 1, 5), (4, 3, 5), (6, 3, 5)];
                let mut i = 0;
                while i < pts.len() {
                    rc.put(cob, pts[i].0, pts[i].1, pts[i].2);
                    i += 1;
                }
                let mut y = 1;
                while y <= 3 {
                    rc.put(cob, 4, y, 4);
                    rc.put(cob, 6, y, 4);
                    rc.put(cob, 4, y, 6);
                    rc.put(cob, 6, y, 6);
                    y += 1;
                }
                let t = rc.wall_torch(N_DIR);
                rc.put(t, 5, 3, 5);
                let planks = rc.sc(SC_OAK_PLANKS);
                let mut z = 2;
                while z <= 8 {
                    rc.put(planks, 2, 3, z);
                    rc.put(planks, 3, 3, z);
                    rc.put(planks, 7, 3, z);
                    rc.put(planks, 8, 3, z);
                    if z <= 3 || z >= 7 {
                        let mut x = 4;
                        while x <= 6 {
                            rc.put(planks, x, 3, z);
                            x += 1;
                        }
                    }
                    z += 1;
                }
                let mut y = 1;
                while y <= 3 {
                    rc.put(planks, 9, y, 3);
                    y += 1;
                }
                let chest = rc.sc(SC_CHEST);
                rc.put(chest, 3, 4, 8);
            } else {
                let bricks = rc.sc(SC_STONE_BRICKS);
                let mut y = 1;
                while y <= 3 {
                    rc.put(bricks, 5, y, 5);
                    y += 1;
                }
                let pts = [(4, 3, 5, W_DIR), (6, 3, 5, E_DIR), (5, 3, 4, S_DIR), (5, 3, 6, N_DIR)];
                let mut i = 0;
                while i < pts.len() {
                    let t = rc.wall_torch(pts[i].3);
                    rc.put(t, pts[i].0, pts[i].1, pts[i].2);
                    i += 1;
                }
                let slab = rc.sc(SC_SMOOTH_STONE_SLAB);
                let pts = [(4, 4), (4, 5), (4, 6), (6, 4), (6, 5), (6, 6), (5, 4), (5, 6)];
                let mut i = 0;
                while i < pts.len() {
                    rc.put(slab, pts[i].0, 1, pts[i].1);
                    i += 1;
                }
            }
        }
        SK_STAIRS_DOWN | SK_START => {
            sh_smooth_box(rc, 0, 0, 0, 4, 10, 4, true);
            sh_small_door(rc, door, 1, 7, 0);
            sh_small_door(rc, 0, 1, 1, 4);
            let bricks = rc.sc(SC_STONE_BRICKS);
            let slab = rc.sc(SC_SMOOTH_STONE_SLAB);
            let pts = [
                (2, 6, 1), (1, 5, 1), (1, 5, 2), (1, 4, 3), (2, 4, 3), (3, 3, 3), (3, 3, 2),
                (3, 2, 1), (2, 2, 1), (1, 1, 1), (1, 1, 2),
            ];
            let mut i = 0;
            while i < pts.len() {
                rc.put(bricks, pts[i].0, pts[i].1, pts[i].2);
                i += 1;
            }
            let pts = [(1, 6, 1), (1, 5, 3), (3, 4, 3), (3, 3, 1), (1, 2, 1), (1, 1, 3)];
            let mut i = 0;
            while i < pts.len() {
                rc.put(slab, pts[i].0, pts[i].1, pts[i].2);
                i += 1;
            }
        }
        SK_STRAIGHT_STAIRS => {
            sh_smooth_box(rc, 0, 0, 0, 4, 10, 7, true);
            sh_small_door(rc, door, 1, 7, 0);
            sh_small_door(rc, 0, 1, 1, 7);
            let stairs = rc.stair(SF_COBBLESTONE, S_DIR);
            let bricks = rc.sc(SC_STONE_BRICKS);
            let mut i = 0;
            while i <= 5 {
                let mut x = 1;
                while x <= 3 {
                    rc.put(stairs, x, 6 - i, 1 + i);
                    x += 1;
                }
                i += 1;
            }
            let mut i = 0;
            while i <= 4 {
                let mut x = 1;
                while x <= 3 {
                    rc.put(bricks, x, 5 - i, 1 + i);
                    x += 1;
                }
                i += 1;
            }
        }
        SK_FIVE => {
            sh_smooth_box(rc, 0, 0, 0, 9, 8, 10, true);
            sh_small_door(rc, door, 4, 3, 0);
            if flags & 1 != 0 {
                rc.fill(0, 3, 1, 0, 5, 3, cave_air());
            }
            if flags & 4 != 0 {
                rc.fill(9, 3, 1, 9, 5, 3, cave_air());
            }
            if flags & 2 != 0 {
                rc.fill(0, 5, 7, 0, 7, 9, cave_air());
            }
            if flags & 8 != 0 {
                rc.fill(9, 5, 7, 9, 7, 9, cave_air());
            }
            rc.fill(5, 1, 10, 7, 3, 10, cave_air());
            sh_smooth_box(rc, 1, 2, 1, 8, 2, 6, false);
            sh_smooth_box(rc, 4, 1, 5, 4, 4, 9, false);
            sh_smooth_box(rc, 8, 1, 5, 8, 4, 9, false);
            sh_smooth_box(rc, 1, 4, 7, 3, 4, 9, false);
            sh_smooth_box(rc, 1, 3, 5, 3, 3, 6, false);
            let slab = rc.sc(SC_SMOOTH_STONE_SLAB);
            rc.fill(1, 3, 4, 3, 3, 4, slab);
            rc.fill(1, 4, 6, 3, 4, 6, slab);
            sh_smooth_box(rc, 5, 1, 7, 7, 1, 8, false);
            rc.fill(5, 1, 9, 7, 1, 9, slab);
            rc.fill(5, 2, 7, 7, 2, 7, slab);
            rc.fill(4, 5, 7, 4, 5, 9, slab);
            rc.fill(8, 5, 7, 8, 5, 9, slab);
            let dbl = rc.sc(SC_SMOOTH_STONE_SLAB_DOUBLE);
            rc.fill(5, 5, 7, 7, 5, 9, dbl);
            let t = rc.wall_torch(S_DIR);
            rc.put(t, 6, 5, 6);
        }
        SK_LIBRARY => {
            let tall = rc.h > 6;
            let hgt = rc.h;
            sh_smooth_box(rc, 0, 0, 0, 13, hgt - 1, 14, true);
            sh_small_door(rc, door, 4, 1, 0);
            let cobweb = rc.sc(SC_COBWEB);
            let mut y = 1;
            while y <= 4 {
                let mut z = 1;
                while z <= 13 {
                    let mut x = 2;
                    while x <= 11 {
                        if rc.rng.next_float() < 0.07 {
                            rc.put(cobweb, x, y, z);
                        }
                        x += 1;
                    }
                    z += 1;
                }
                y += 1;
            }
            let planks = rc.sc(SC_OAK_PLANKS);
            let shelf = rc.sc(SC_BOOKSHELF);
            let mut d = 1;
            while d <= 13 {
                let block = if (d - 1) % 4 == 0 { planks } else { shelf };
                rc.fill(1, 1, d, 1, 4, d, block);
                rc.fill(12, 1, d, 12, 4, d, block);
                if block == planks {
                    let e = rc.wall_torch(E_DIR);
                    rc.put(e, 2, 3, d);
                    let w = rc.wall_torch(W_DIR);
                    rc.put(w, 11, 3, d);
                }
                if tall {
                    rc.fill(1, 6, d, 1, 9, d, block);
                    rc.fill(12, 6, d, 12, 9, d, block);
                }
                d += 1;
            }
            let ds = [3, 5, 7, 9, 11];
            let mut i = 0;
            while i < ds.len() {
                let d = ds[i];
                rc.fill(3, 1, d, 4, 3, d, shelf);
                rc.fill(6, 1, d, 7, 3, d, shelf);
                rc.fill(9, 1, d, 10, 3, d, shelf);
                i += 1;
            }
            if tall {
                rc.fill(1, 5, 1, 3, 5, 13, planks);
                rc.fill(10, 5, 1, 12, 5, 13, planks);
                rc.fill(4, 5, 1, 9, 5, 2, planks);
                rc.fill(4, 5, 12, 9, 5, 13, planks);
                rc.put(planks, 9, 5, 11);
                rc.put(planks, 8, 5, 11);
                rc.put(planks, 9, 5, 10);
                let of = FF_OAK;
                rc.fill(3, 6, 3, 3, 6, 11, rc.fence(of, FM_N | FM_S));
                rc.fill(10, 6, 3, 10, 6, 9, rc.fence(of, FM_N | FM_S));
                rc.fill(4, 6, 2, 9, 6, 2, rc.fence(of, FM_W | FM_E));
                rc.fill(4, 6, 12, 7, 6, 12, rc.fence(of, FM_W | FM_E));
                rc.put(rc.fence(of, FM_N | FM_E), 3, 6, 2);
                rc.put(rc.fence(of, FM_S | FM_E), 3, 6, 12);
                rc.put(rc.fence(of, FM_N | FM_W), 10, 6, 2);
                let mut i = 0;
                while i <= 2 {
                    rc.put(rc.fence(of, FM_S | FM_W), 8 + i, 6, 12 - i);
                    if i != 2 {
                        rc.put(rc.fence(of, FM_N | FM_E), 8 + i, 6, 11 - i);
                    }
                    i += 1;
                }
                let fpts: [(i32, i32, i32, i32); 16] = [
                    (6, 9, 7, FM_E), (7, 9, 7, FM_W), (6, 8, 7, FM_E), (7, 8, 7, FM_W),
                    (6, 7, 7, 15), (7, 7, 7, 15), (5, 7, 7, FM_E), (8, 7, 7, FM_W),
                    (6, 7, 6, FM_E | FM_N), (6, 7, 8, FM_E | FM_S), (7, 7, 6, FM_W | FM_N),
                    (7, 7, 8, FM_W | FM_S), (6, 9, 7, 0), (6, 9, 7, 0), (6, 9, 7, 0), (6, 9, 7, 0),
                ];
                let mut i = 0;
                while i < 12 {
                    let st = rc.fence(of, fpts[i].3);
                    rc.put(st, fpts[i].0, fpts[i].1, fpts[i].2);
                    i += 1;
                }
                let torch = rc.sc(SC_TORCH);
                let tpts = [(5, 8, 7), (8, 8, 7), (6, 8, 6), (6, 8, 8), (7, 8, 6), (7, 8, 8)];
                let mut i = 0;
                while i < tpts.len() {
                    rc.put(torch, tpts[i].0, tpts[i].1, tpts[i].2);
                    i += 1;
                }
            }
            let chest = rc.sc(SC_CHEST);
            rc.put(chest, 3, 3, 5);
            if tall {
                rc.put(cave_air(), 12, 9, 1);
                rc.put(chest, 12, 8, 1);
            }
        }
        SK_PORTAL => {
            sh_smooth_box(rc, 0, 0, 0, 10, 7, 15, false);
            sh_small_door(rc, 2, 4, 1, 0);
            sh_smooth_box(rc, 1, 6, 1, 1, 6, 14, false);
            sh_smooth_box(rc, 9, 6, 1, 9, 6, 14, false);
            sh_smooth_box(rc, 2, 6, 1, 8, 6, 2, false);
            sh_smooth_box(rc, 2, 6, 14, 8, 6, 14, false);
            sh_smooth_box(rc, 1, 1, 1, 2, 1, 4, false);
            sh_smooth_box(rc, 8, 1, 1, 9, 1, 4, false);
            let lava = rc.sc(SC_LAVA);
            rc.fill(1, 1, 1, 1, 1, 3, lava);
            rc.fill(9, 1, 1, 9, 1, 3, lava);
            sh_smooth_box(rc, 3, 1, 8, 7, 1, 12, false);
            rc.fill(4, 1, 9, 6, 1, 11, lava);
            let bars = FF_IRON_BARS;
            let ns = rc.fence(bars, FM_N | FM_S);
            let mut z = 3;
            while z <= 13 {
                let mut y = 3;
                while y <= 4 {
                    rc.put(ns, 0, y, z);
                    rc.put(ns, 10, y, z);
                    y += 1;
                }
                z += 2;
            }
            let we = rc.fence(bars, FM_W | FM_E);
            let mut x = 2;
            while x <= 8 {
                rc.put(we, x, 3, 15);
                rc.put(we, x, 4, 15);
                x += 2;
            }
            sh_smooth_box(rc, 4, 1, 5, 6, 1, 7, false);
            sh_smooth_box(rc, 4, 2, 6, 6, 2, 7, false);
            sh_smooth_box(rc, 4, 3, 7, 6, 3, 7, false);
            let stairs = rc.stair(SF_STONE_BRICK, N_DIR);
            let mut x = 4;
            while x <= 6 {
                rc.put(stairs, x, 1, 4);
                rc.put(stairs, x, 2, 5);
                rc.put(stairs, x, 3, 6);
                x += 1;
            }
            let mut eyes = [false; 12];
            let mut i = 0;
            while i < 12 {
                eyes[i] = rc.rng.next_float() > 0.9;
                i += 1;
            }
            let frames: [(i32, i32, i32); 12] = [
                (N_DIR, 4, 8), (N_DIR, 5, 8), (N_DIR, 6, 8),
                (S_DIR, 4, 12), (S_DIR, 5, 12), (S_DIR, 6, 12),
                (E_DIR, 3, 9), (E_DIR, 3, 10), (E_DIR, 3, 11),
                (W_DIR, 7, 9), (W_DIR, 7, 10), (W_DIR, 7, 11),
            ];
            let mut i = 0;
            while i < 12 {
                let st = rc.portal_frame(frames[i].0, eyes[i]);
                rc.put(st, frames[i].1, 3, frames[i].2);
                i += 1;
            }
            let mut all_eyes = true;
            let mut i = 0;
            while i < 12 {
                if !eyes[i] {
                    all_eyes = false;
                }
                i += 1;
            }
            if all_eyes {
                let ep = rc.sc(SC_END_PORTAL);
                let mut z = 9;
                while z <= 11 {
                    let mut x = 4;
                    while x <= 6 {
                        rc.put(ep, x, 3, z);
                        x += 1;
                    }
                    z += 1;
                }
            }
            let sp = rc.sc(SC_SPAWNER);
            rc.put(sp, 5, 3, 6);
        }
        SK_FILLER => {
            let bricks = rc.sc(SC_STONE_BRICKS);
            let d = rc.p.f2;
            let mut i = 0;
            while i < d {
                let mut x = 0;
                while x <= 4 {
                    rc.put(bricks, x, 0, i);
                    rc.put(bricks, x, 4, i);
                    x += 1;
                }
                let mut y = 1;
                while y <= 3 {
                    rc.put(bricks, 0, y, i);
                    rc.put(bricks, 4, y, i);
                    let mut x = 1;
                    while x <= 3 {
                        rc.put(cave_air(), x, y, i);
                        x += 1;
                    }
                    y += 1;
                }
                i += 1;
            }
        }
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// Nether fortress (NetherFortressPieces; geometry from Horizon)
// ---------------------------------------------------------------------------
const FK_BRIDGE_STRAIGHT: i32 = 0;
const FK_BRIDGE_CROSSING: i32 = 1;
const FK_ROOM_CROSSING: i32 = 2;
const FK_STAIRS_ROOM: i32 = 3;
const FK_MONSTER_THRONE: i32 = 4;
const FK_CASTLE_ENTRANCE: i32 = 5;
const FK_STALK_ROOM: i32 = 6;
const FK_SMALL_CORRIDOR: i32 = 7;
const FK_SMALL_CROSSING: i32 = 8;
const FK_SMALL_RIGHT: i32 = 9;
const FK_SMALL_LEFT: i32 = 10;
const FK_CORRIDOR_STAIRS: i32 = 11;
const FK_CORRIDOR_BALCONY: i32 = 12;
const FK_BRIDGE_END: i32 = 13;

fn fk_offset(kind: i32) -> (i32, i32, i32, i32, i32, i32) {
    match kind {
        FK_BRIDGE_STRAIGHT => (-1, -3, 0, 5, 10, 19),
        FK_BRIDGE_CROSSING => (-8, -3, 0, 19, 10, 19),
        FK_ROOM_CROSSING => (-2, 0, 0, 7, 9, 7),
        FK_STAIRS_ROOM => (-2, 0, 0, 7, 11, 7),
        FK_MONSTER_THRONE => (-2, 0, 0, 7, 8, 9),
        FK_CASTLE_ENTRANCE | FK_STALK_ROOM => (-5, -3, 0, 13, 14, 13),
        FK_SMALL_CORRIDOR | FK_SMALL_CROSSING | FK_SMALL_RIGHT | FK_SMALL_LEFT => (-1, 0, 0, 5, 7, 5),
        FK_CORRIDOR_STAIRS => (-1, -7, 0, 5, 14, 10),
        FK_CORRIDOR_BALCONY => (-3, 0, 0, 9, 7, 9),
        _ => (-1, -3, 0, 5, 10, 8),
    }
}

fn fk_name(kind: i32) -> &'static str {
    match kind {
        FK_BRIDGE_STRAIGHT => "bridge_straight",
        FK_BRIDGE_CROSSING => "bridge_crossing",
        FK_ROOM_CROSSING => "room_crossing",
        FK_STAIRS_ROOM => "stairs_room",
        FK_MONSTER_THRONE => "monster_throne",
        FK_CASTLE_ENTRANCE => "castle_entrance",
        FK_STALK_ROOM => "stalk_room",
        FK_SMALL_CORRIDOR => "small_corridor",
        FK_SMALL_CROSSING => "small_corridor_crossing",
        FK_SMALL_RIGHT => "small_corridor_right",
        FK_SMALL_LEFT => "small_corridor_left",
        FK_CORRIDOR_STAIRS => "corridor_stairs",
        FK_CORRIDOR_BALCONY => "corridor_balcony",
        _ => "bridge_end",
    }
}

fn fortress_create(kind: i32, r: &mut JR, foot: [i32; 3], dir: i32, depth: i32, pieces: &[Piece], castle: bool) -> Option<Piece> {
    let (ox, oy, oz, w, h, d) = fk_offset(kind);
    let bb = orient_box(foot[0], foot[1], foot[2], ox, oy, oz, w, h, d, dir);
    if bb.y0 <= 10 || any_collision(pieces, &bb) {
        return None;
    }
    let mut p = lpiece(TY_FORTRESS, kind, fk_name(kind), dir, depth, bb, w, h, d);
    p.f0 = if castle { 1 } else { 0 };
    match kind {
        FK_BRIDGE_END => {
            p.f2 = r.next(32);
        }
        FK_SMALL_RIGHT | FK_SMALL_LEFT => {
            p.f1 = if r.next_int(3) == 0 { 1 } else { 0 };
        }
        _ => {}
    }
    Some(p)
}

struct FortressBuilder {
    pieces: Vec<Piece>,
    bridge: Vec<(i32, i32, i32, i32, bool)>, // kind, weight, max, count, allow_in_row
    castle: Vec<(i32, i32, i32, i32, bool)>,
    previous: Option<i32>,
    pending: Vec<usize>,
}

impl FortressBuilder {
    fn new(start: Piece) -> FortressBuilder {
        let bridge = vec![
            (FK_BRIDGE_STRAIGHT, 30, 0, 0, true),
            (FK_BRIDGE_CROSSING, 10, 4, 0, false),
            (FK_ROOM_CROSSING, 10, 4, 0, false),
            (FK_STAIRS_ROOM, 10, 3, 0, false),
            (FK_MONSTER_THRONE, 5, 2, 0, false),
            (FK_CASTLE_ENTRANCE, 5, 1, 0, false),
        ];
        let castle = vec![
            (FK_SMALL_CORRIDOR, 25, 0, 0, true),
            (FK_SMALL_CROSSING, 15, 5, 0, false),
            (FK_SMALL_RIGHT, 5, 10, 0, false),
            (FK_SMALL_LEFT, 5, 10, 0, false),
            (FK_CORRIDOR_STAIRS, 10, 3, 0, true),
            (FK_CORRIDOR_BALCONY, 7, 2, 0, false),
            (FK_STALK_ROOM, 5, 2, 0, false),
        ];
        FortressBuilder {
            pieces: vec![start],
            bridge,
            castle,
            previous: None,
            pending: Vec::new(),
        }
    }

    fn generate_piece(&mut self, r: &mut JR, foot: [i32; 3], dir: i32, depth: i32, castle: bool) -> Option<Piece> {
        let list: Vec<(i32, i32, i32, i32, bool)> = if castle { self.castle.clone() } else { self.bridge.clone() };
        let mut any = false;
        for w in &list {
            if w.2 > 0 && w.3 < w.2 {
                any = true;
            }
        }
        let total = if any {
            let mut t = 0;
            for w in &list {
                t += w.1;
            }
            t
        } else {
            -1
        };
        if total > 0 && depth <= 30 {
            let mut attempt = 0;
            while attempt < 5 {
                attempt += 1;
                let mut selection = r.next_int(total);
                let mut list = list.clone();
                let mut i = 0;
                while i < list.len() {
                    let (kind, weight, max, count, allow_in_row) = list[i];
                    selection -= weight;
                    if selection < 0 {
                        let place = max == 0 || count < max;
                        if !place || (self.previous == Some(kind) && !allow_in_row) {
                            break;
                        }
                        if let Some(p) = fortress_create(kind, r, foot, dir, depth, &self.pieces, castle) {
                            list[i].3 = count + 1;
                            self.previous = Some(kind);
                            if max != 0 && count + 1 >= max {
                                list.remove(i);
                            }
                            if castle {
                                self.castle = list;
                            } else {
                                self.bridge = list;
                            }
                            return Some(p);
                        }
                    }
                    i += 1;
                }
            }
        }
        fortress_create(FK_BRIDGE_END, r, foot, dir, depth, &self.pieces, castle)
    }

    fn add(&mut self, r: &mut JR, foot: [i32; 3], dir: i32, depth: i32, castle: bool) {
        let sb = self.pieces[0].bb;
        if (foot[0] - sb.x0).abs() <= 112 && (foot[2] - sb.z0).abs() <= 112 {
            if let Some(p) = self.generate_piece(r, foot, dir, depth + 1, castle) {
                self.pieces.push(p);
                self.pending.push(self.pieces.len() - 1);
            }
        } else {
            let _ = fortress_create(FK_BRIDGE_END, r, foot, dir, depth, &self.pieces, castle);
        }
    }

    fn forward(&mut self, r: &mut JR, i: usize, xo: i32, yo: i32, castle: bool) {
        let p = self.pieces[i];
        let (foot, dir) = foot_forward(&p.bb, p.rot, xo, yo);
        self.add(r, foot, dir, p.depth, castle);
    }
    fn side(&mut self, r: &mut JR, i: usize, right: bool, yo: i32, zo: i32, castle: bool) {
        let p = self.pieces[i];
        let (foot, dir) = foot_side(&p.bb, p.rot, right, yo, zo);
        self.add(r, foot, dir, p.depth, castle);
    }

    fn add_children(&mut self, r: &mut JR, i: usize) {
        let p = self.pieces[i];
        let kind = p.kind;
        let ori = p.rot;
        match kind {
            FK_BRIDGE_CROSSING => {
                self.forward(r, i, 8, 3, false);
                self.side(r, i, false, 3, 8, false);
                self.side(r, i, true, 3, 8, false);
            }
            FK_BRIDGE_STRAIGHT => self.forward(r, i, 1, 3, false),
            FK_CORRIDOR_STAIRS | FK_SMALL_CORRIDOR => self.forward(r, i, 1, 0, true),
            FK_CORRIDOR_BALCONY => {
                let z_off = if ori == W_DIR || ori == N_DIR { 5 } else { 1 };
                let c1 = r.next_int(8) > 0;
                self.side(r, i, false, 0, z_off, c1);
                let c2 = r.next_int(8) > 0;
                self.side(r, i, true, 0, z_off, c2);
            }
            FK_CASTLE_ENTRANCE => self.forward(r, i, 5, 3, true),
            FK_SMALL_CROSSING => {
                self.forward(r, i, 1, 0, true);
                self.side(r, i, false, 0, 1, true);
                self.side(r, i, true, 0, 1, true);
            }
            FK_SMALL_LEFT => self.side(r, i, false, 0, 1, true),
            FK_SMALL_RIGHT => self.side(r, i, true, 0, 1, true),
            FK_STALK_ROOM => {
                self.forward(r, i, 5, 3, true);
                self.forward(r, i, 5, 11, true);
            }
            FK_ROOM_CROSSING => {
                self.forward(r, i, 2, 0, false);
                self.side(r, i, false, 0, 2, false);
                self.side(r, i, true, 0, 2, false);
            }
            FK_STAIRS_ROOM => self.side(r, i, true, 6, 2, false),
            _ => {}
        }
    }
}

unsafe fn gen_fortress(cx: i32, cz: i32) -> StartBuild {
    let mut r = JR::new();
    r.set_large_feature_seed(S2_SEED, cx, cz);
    let dir = r.next_int(4);
    let bb = make_bbox(cx * 16 + 2, 64, cz * 16 + 2, dir, 19, 10, 19);
    let start = lpiece(TY_FORTRESS, FK_BRIDGE_CROSSING, "bridge_crossing", dir, 0, bb, 19, 10, 19);
    let mut b = FortressBuilder::new(start);
    b.add_children(&mut r, 0);
    while !b.pending.is_empty() {
        let idx = r.next_int(b.pending.len() as i32);
        if idx < 0 || idx as usize >= b.pending.len() {
            break;
        }
        let next = b.pending.remove(idx as usize);
        b.add_children(&mut r, next);
    }
    let mut all = b.pieces[0].bb;
    let mut i = 1;
    while i < b.pieces.len() {
        all.encap(&b.pieces[i].bb);
        i += 1;
    }
    let span = 70 - 48 + 1 - all.yspan();
    let y = if span > 1 { 48 + r.next_int(span) } else { 48 };
    let dy = y - all.y0;
    for p in b.pieces.iter_mut() {
        p.bb.move_by(0, dy, 0);
    }
    let mut sb = b.pieces[0].bb;
    let mut i = 1;
    while i < b.pieces.len() {
        sb.encap(&b.pieces[i].bb);
        i += 1;
    }
    StartBuild {
        ty: TY_FORTRESS,
        bb: sb,
        pieces: b.pieces,
    }
}

// ---- nether fortress block geometry ---------------------------------------
fn f_column(rc: &mut RC, x: i32, z: i32, bricks: i32) {
    // fixed-depth support pillar below the piece floor (no live terrain here)
    let mut i = 1;
    while i <= 10 {
        rc.put(bricks, x, -i, z);
        i += 1;
    }
}

unsafe fn f_castle_hall(rc: &mut RC, bricks: i32) {
    rc.fill(0, 3, 0, 12, 4, 12, bricks);
    rc.fill(0, 5, 0, 12, 13, 12, cave_air());
    rc.fill(0, 5, 0, 1, 12, 12, bricks);
    rc.fill(11, 5, 0, 12, 12, 12, bricks);
    rc.fill(2, 5, 11, 4, 12, 12, bricks);
    rc.fill(8, 5, 11, 10, 12, 12, bricks);
    rc.fill(5, 9, 11, 7, 12, 12, bricks);
    rc.fill(2, 5, 0, 4, 12, 1, bricks);
    rc.fill(8, 5, 0, 10, 12, 1, bricks);
    rc.fill(5, 9, 0, 7, 12, 1, bricks);
    rc.fill(2, 11, 2, 10, 12, 10, bricks);
}

unsafe fn f_battlements(rc: &mut RC, bricks: i32) {
    let fb = FF_NETHER_BRICK;
    let is = [1, 3, 5, 7, 9, 11];
    let mut k = 0;
    while k < is.len() {
        let i = is[k];
        let we = rc.fence(fb, FM_W | FM_E);
        let ns = rc.fence(fb, FM_N | FM_S);
        rc.fill(i, 10, 0, i, 11, 0, we);
        rc.fill(i, 10, 12, i, 11, 12, we);
        rc.fill(0, 10, i, 0, 11, i, ns);
        rc.fill(12, 10, i, 12, 11, i, ns);
        rc.put(bricks, i, 13, 0);
        rc.put(bricks, i, 13, 12);
        rc.put(bricks, 0, 13, i);
        rc.put(bricks, 12, 13, i);
        if i != 11 {
            rc.put(we, i + 1, 13, 0);
            rc.put(we, i + 1, 13, 12);
            rc.put(ns, 0, 13, i + 1);
            rc.put(ns, 12, 13, i + 1);
        }
        k += 1;
    }
    rc.put(rc.fence(fb, FM_N | FM_E), 0, 13, 0);
    rc.put(rc.fence(fb, FM_S | FM_E), 0, 13, 12);
    rc.put(rc.fence(fb, FM_S | FM_W), 12, 13, 12);
    rc.put(rc.fence(fb, FM_N | FM_W), 12, 13, 0);
}

unsafe fn f_castle_floor(rc: &mut RC, bricks: i32) {
    rc.fill(4, 2, 0, 8, 2, 12, bricks);
    rc.fill(0, 2, 4, 12, 2, 8, bricks);
    rc.fill(4, 0, 0, 8, 1, 3, bricks);
    rc.fill(4, 0, 9, 8, 1, 12, bricks);
    rc.fill(0, 0, 4, 3, 1, 8, bricks);
    rc.fill(9, 0, 4, 12, 1, 8, bricks);
    let mut x = 4;
    while x <= 8 {
        let mut z = 0;
        while z <= 2 {
            f_column(rc, x, z, bricks);
            f_column(rc, x, 12 - z, bricks);
            z += 1;
        }
        x += 1;
    }
    let mut x = 0;
    while x <= 2 {
        let mut z = 4;
        while z <= 8 {
            f_column(rc, x, z, bricks);
            f_column(rc, 12 - x, z, bricks);
            z += 1;
        }
        x += 1;
    }
}

unsafe fn f_corridor_floor(rc: &mut RC, bricks: i32) {
    rc.fill(0, 0, 0, 4, 1, 4, bricks);
    rc.fill(0, 2, 0, 4, 5, 4, cave_air());
}
unsafe fn f_corridor_roof(rc: &mut RC, bricks: i32) {
    rc.fill(0, 6, 0, 4, 6, 4, bricks);
    let mut x = 0;
    while x <= 4 {
        let mut z = 0;
        while z <= 4 {
            f_column(rc, x, z, bricks);
            z += 1;
        }
        x += 1;
    }
}

unsafe fn render_fortress(rc: &mut RC) {
    let kind = rc.p.kind;
    let bricks = rc.sc(SC_NETHER_BRICKS);
    let fb = FF_NETHER_BRICK;
    let we = rc.fence(fb, FM_W | FM_E);
    let ns = rc.fence(fb, FM_N | FM_S);
    let nse = rc.fence(fb, FM_N | FM_S | FM_E);
    let nsw = rc.fence(fb, FM_N | FM_S | FM_W);
    match kind {
        FK_BRIDGE_CROSSING => {
            rc.fill(7, 3, 0, 11, 4, 18, bricks);
            rc.fill(0, 3, 7, 18, 4, 11, bricks);
            rc.fill(7, 5, 0, 7, 5, 7, bricks);
            rc.fill(7, 5, 11, 7, 5, 18, bricks);
            rc.fill(11, 5, 0, 11, 5, 7, bricks);
            rc.fill(11, 5, 11, 11, 5, 18, bricks);
            rc.fill(0, 5, 7, 7, 5, 7, bricks);
            rc.fill(11, 5, 7, 18, 5, 7, bricks);
            rc.fill(0, 5, 11, 7, 5, 11, bricks);
            rc.fill(11, 5, 11, 18, 5, 11, bricks);
            rc.fill(7, 2, 0, 11, 2, 5, bricks);
            rc.fill(7, 2, 13, 11, 2, 18, bricks);
            rc.fill(7, 0, 0, 11, 1, 3, bricks);
            rc.fill(7, 0, 15, 11, 1, 18, bricks);
            rc.fill(0, 2, 7, 5, 2, 11, bricks);
            rc.fill(13, 2, 7, 18, 2, 11, bricks);
            rc.fill(0, 0, 7, 3, 1, 11, bricks);
            rc.fill(15, 0, 7, 18, 1, 11, bricks);
            rc.fill(8, 5, 0, 10, 7, 18, cave_air());
            rc.fill(0, 5, 8, 18, 7, 10, cave_air());
            let mut x = 7;
            while x <= 11 {
                let mut z = 0;
                while z <= 2 {
                    f_column(rc, x, z, bricks);
                    f_column(rc, x, 18 - z, bricks);
                    z += 1;
                }
                x += 1;
            }
            let mut x = 0;
            while x <= 2 {
                let mut z = 7;
                while z <= 11 {
                    f_column(rc, x, z, bricks);
                    f_column(rc, 18 - x, z, bricks);
                    z += 1;
                }
                x += 1;
            }
        }
        FK_BRIDGE_STRAIGHT => {
            rc.fill(0, 3, 0, 4, 4, 18, bricks);
            rc.fill(1, 5, 0, 3, 7, 18, cave_air());
            rc.fill(0, 5, 0, 0, 5, 18, bricks);
            rc.fill(4, 5, 0, 4, 5, 18, bricks);
            rc.fill(0, 2, 0, 4, 2, 5, bricks);
            rc.fill(0, 2, 13, 4, 2, 18, bricks);
            rc.fill(0, 0, 0, 4, 1, 3, bricks);
            rc.fill(0, 0, 15, 4, 1, 18, bricks);
            let mut x = 0;
            while x <= 4 {
                let mut z = 0;
                while z <= 2 {
                    f_column(rc, x, z, bricks);
                    f_column(rc, x, 18 - z, bricks);
                    z += 1;
                }
                x += 1;
            }
            rc.fill(0, 1, 1, 0, 4, 1, nse);
            rc.fill(0, 3, 4, 0, 4, 4, nse);
            rc.fill(0, 3, 14, 0, 4, 14, nse);
            rc.fill(0, 1, 17, 0, 4, 17, nse);
            rc.fill(4, 1, 1, 4, 4, 1, nsw);
            rc.fill(4, 3, 4, 4, 4, 4, nsw);
            rc.fill(4, 3, 14, 4, 4, 14, nsw);
            rc.fill(4, 1, 17, 4, 4, 17, nsw);
        }
        FK_BRIDGE_END => {
            let mut r = JR::new();
            r.set_seed(rc.p.f2 as i64 as u64);
            let mut x = 0;
            while x <= 4 {
                let mut y = 3;
                while y <= 4 {
                    let z = r.next_int(8);
                    rc.fill(x, y, 0, x, y, z, bricks);
                    y += 1;
                }
                x += 1;
            }
            let z = r.next_int(8);
            rc.fill(0, 5, 0, 0, 5, z, bricks);
            let z = r.next_int(8);
            rc.fill(4, 5, 0, 4, 5, z, bricks);
            let mut x = 0;
            while x <= 4 {
                let z = r.next_int(5);
                rc.fill(x, 2, 0, x, 2, z, bricks);
                x += 1;
            }
            let mut x = 0;
            while x <= 4 {
                let mut y = 0;
                while y <= 1 {
                    let z = r.next_int(3);
                    rc.fill(x, y, 0, x, y, z, bricks);
                    y += 1;
                }
                x += 1;
            }
        }
        FK_CORRIDOR_STAIRS => {
            let stairs = rc.stair(SF_NETHER_BRICK, S_DIR);
            let mut step = 0;
            while step <= 9 {
                let z = step;
                let floor = (7 - step).max(1);
                let roof = (floor + 5).max(14 - step).min(13);
                rc.fill(0, 0, z, 4, floor, z, bricks);
                rc.fill(1, floor + 1, z, 3, roof - 1, z, cave_air());
                if step <= 6 {
                    let mut x = 1;
                    while x <= 3 {
                        rc.put(stairs, x, floor + 1, z);
                        x += 1;
                    }
                }
                rc.fill(0, roof, z, 4, roof, z, bricks);
                rc.fill(0, floor + 1, z, 0, roof - 1, z, bricks);
                rc.fill(4, floor + 1, z, 4, roof - 1, z, bricks);
                if step % 2 == 0 {
                    rc.fill(0, floor + 2, z, 0, floor + 3, z, ns);
                    rc.fill(4, floor + 2, z, 4, floor + 3, z, ns);
                }
                let mut x = 0;
                while x <= 4 {
                    f_column(rc, x, z, bricks);
                    x += 1;
                }
                step += 1;
            }
        }
        FK_CORRIDOR_BALCONY => {
            rc.fill(0, 0, 0, 8, 1, 8, bricks);
            rc.fill(0, 2, 0, 8, 5, 8, cave_air());
            rc.fill(0, 6, 0, 8, 6, 5, bricks);
            rc.fill(0, 2, 0, 2, 5, 0, bricks);
            rc.fill(6, 2, 0, 8, 5, 0, bricks);
            rc.fill(1, 3, 0, 1, 4, 0, we);
            rc.fill(7, 3, 0, 7, 4, 0, we);
            rc.fill(0, 2, 4, 8, 2, 8, bricks);
            rc.fill(1, 1, 4, 2, 2, 4, cave_air());
            rc.fill(6, 1, 4, 7, 2, 4, cave_air());
            rc.fill(1, 3, 8, 7, 3, 8, we);
            rc.put(rc.fence(fb, FM_E | FM_S), 0, 3, 8);
            rc.put(rc.fence(fb, FM_W | FM_S), 8, 3, 8);
            rc.fill(0, 3, 6, 0, 3, 7, ns);
            rc.fill(8, 3, 6, 8, 3, 7, ns);
            rc.fill(0, 3, 4, 0, 5, 5, bricks);
            rc.fill(8, 3, 4, 8, 5, 5, bricks);
            rc.fill(1, 3, 5, 2, 5, 5, bricks);
            rc.fill(6, 3, 5, 7, 5, 5, bricks);
            rc.fill(1, 4, 5, 1, 5, 5, we);
            rc.fill(7, 4, 5, 7, 5, 5, we);
            let mut x = 0;
            while x <= 8 {
                let mut z = 0;
                while z <= 5 {
                    f_column(rc, x, z, bricks);
                    z += 1;
                }
                x += 1;
            }
        }
        FK_CASTLE_ENTRANCE => {
            f_castle_hall(rc, bricks);
            rc.fill(5, 8, 0, 7, 8, 0, rc.fence(fb, 0));
            f_battlements(rc, bricks);
            let zs = [3, 5, 7, 9];
            let mut k = 0;
            while k < zs.len() {
                let z = zs[k];
                rc.fill(1, 7, z, 1, 8, z, nsw);
                rc.fill(11, 7, z, 11, 8, z, nse);
                k += 1;
            }
            f_castle_floor(rc, bricks);
            rc.fill(5, 5, 5, 7, 5, 7, bricks);
            rc.fill(6, 1, 6, 6, 4, 6, cave_air());
            rc.put(bricks, 6, 0, 6);
            rc.put(rc.sc(SC_LAVA), 6, 5, 6);
        }
        FK_STALK_ROOM => {
            f_castle_hall(rc, bricks);
            f_battlements(rc, bricks);
            let zs = [3, 5, 7, 9];
            let mut k = 0;
            while k < zs.len() {
                let z = zs[k];
                rc.fill(1, 7, z, 1, 8, z, nsw);
                rc.fill(11, 7, z, 11, 8, z, nse);
                k += 1;
            }
            let stairs = rc.stair(SF_NETHER_BRICK, N_DIR);
            let mut i = 0;
            while i <= 6 {
                let z = i + 4;
                let mut x = 5;
                while x <= 7 {
                    rc.put(stairs, x, 5 + i, z);
                    x += 1;
                }
                if z >= 5 && z <= 8 {
                    rc.fill(5, 5, z, 7, i + 4, z, bricks);
                }
                if z >= 9 && z <= 10 {
                    rc.fill(5, 8, z, 7, i + 4, z, bricks);
                }
                if i >= 1 {
                    rc.fill(5, 6 + i, z, 7, 9 + i, z, cave_air());
                }
                i += 1;
            }
            let mut x = 5;
            while x <= 7 {
                rc.put(stairs, x, 12, 11);
                x += 1;
            }
            rc.fill(5, 6, 7, 5, 7, 7, nse);
            rc.fill(7, 6, 7, 7, 7, 7, nsw);
            rc.fill(5, 13, 12, 7, 13, 12, cave_air());
            rc.fill(2, 5, 2, 3, 5, 3, bricks);
            rc.fill(2, 5, 9, 3, 5, 10, bricks);
            rc.fill(2, 5, 4, 2, 5, 8, bricks);
            rc.fill(9, 5, 2, 10, 5, 3, bricks);
            rc.fill(9, 5, 9, 10, 5, 10, bricks);
            rc.fill(10, 5, 4, 10, 5, 8, bricks);
            let sw = rc.stair(SF_NETHER_BRICK, W_DIR);
            let se = rc.stair(SF_NETHER_BRICK, E_DIR);
            let zz = [2, 3, 9, 10];
            let mut k = 0;
            while k < zz.len() {
                rc.put(sw, 4, 5, zz[k]);
                rc.put(se, 8, 5, zz[k]);
                k += 1;
            }
            let soul = rc.sc(SC_SOUL_SAND);
            let wart = rc.sc(SC_NETHER_WART);
            rc.fill(3, 4, 4, 4, 4, 8, soul);
            rc.fill(8, 4, 4, 9, 4, 8, soul);
            rc.fill(3, 5, 4, 4, 5, 8, wart);
            rc.fill(8, 5, 4, 9, 5, 8, wart);
            f_castle_floor(rc, bricks);
        }
        FK_SMALL_CORRIDOR => {
            f_corridor_floor(rc, bricks);
            rc.fill(0, 2, 0, 0, 5, 4, bricks);
            rc.fill(4, 2, 0, 4, 5, 4, bricks);
            rc.fill(0, 3, 1, 0, 4, 1, ns);
            rc.fill(0, 3, 3, 0, 4, 3, ns);
            rc.fill(4, 3, 1, 4, 4, 1, ns);
            rc.fill(4, 3, 3, 4, 4, 3, ns);
            f_corridor_roof(rc, bricks);
        }
        FK_SMALL_CROSSING => {
            f_corridor_floor(rc, bricks);
            rc.fill(0, 2, 0, 0, 5, 0, bricks);
            rc.fill(4, 2, 0, 4, 5, 0, bricks);
            rc.fill(0, 2, 4, 0, 5, 4, bricks);
            rc.fill(4, 2, 4, 4, 5, 4, bricks);
            f_corridor_roof(rc, bricks);
        }
        FK_SMALL_LEFT => {
            f_corridor_floor(rc, bricks);
            rc.fill(4, 2, 0, 4, 5, 4, bricks);
            rc.fill(4, 3, 1, 4, 4, 1, ns);
            rc.fill(4, 3, 3, 4, 4, 3, ns);
            rc.fill(0, 2, 0, 0, 5, 0, bricks);
            rc.fill(0, 2, 4, 3, 5, 4, bricks);
            rc.fill(1, 3, 4, 1, 4, 4, we);
            rc.fill(3, 3, 4, 3, 4, 4, we);
            if rc.p.f1 != 0 {
                rc.put(rc.sc(SC_CHEST), 3, 2, 3);
            }
            f_corridor_roof(rc, bricks);
        }
        FK_SMALL_RIGHT => {
            f_corridor_floor(rc, bricks);
            rc.fill(0, 2, 0, 0, 5, 4, bricks);
            rc.fill(0, 3, 1, 0, 4, 1, ns);
            rc.fill(0, 3, 3, 0, 4, 3, ns);
            rc.fill(4, 2, 0, 4, 5, 0, bricks);
            rc.fill(1, 2, 4, 4, 5, 4, bricks);
            rc.fill(1, 3, 4, 1, 4, 4, we);
            rc.fill(3, 3, 4, 3, 4, 4, we);
            if rc.p.f1 != 0 {
                rc.put(rc.sc(SC_CHEST), 1, 2, 3);
            }
            f_corridor_roof(rc, bricks);
        }
        FK_MONSTER_THRONE => {
            rc.fill(0, 2, 0, 6, 7, 7, cave_air());
            rc.fill(1, 0, 0, 5, 1, 7, bricks);
            rc.fill(1, 2, 1, 5, 2, 7, bricks);
            rc.fill(1, 3, 2, 5, 3, 7, bricks);
            rc.fill(1, 4, 3, 5, 4, 7, bricks);
            rc.fill(1, 2, 0, 1, 4, 2, bricks);
            rc.fill(5, 2, 0, 5, 4, 2, bricks);
            rc.fill(1, 5, 2, 1, 5, 3, bricks);
            rc.fill(5, 5, 2, 5, 5, 3, bricks);
            rc.fill(0, 5, 3, 0, 5, 8, bricks);
            rc.fill(6, 5, 3, 6, 5, 8, bricks);
            rc.fill(1, 5, 8, 5, 5, 8, bricks);
            rc.put(rc.fence(fb, FM_W), 1, 6, 3);
            rc.put(rc.fence(fb, FM_E), 5, 6, 3);
            rc.put(rc.fence(fb, FM_E | FM_N), 0, 6, 3);
            rc.put(rc.fence(fb, FM_W | FM_N), 6, 6, 3);
            rc.fill(0, 6, 4, 0, 6, 7, ns);
            rc.fill(6, 6, 4, 6, 6, 7, ns);
            rc.put(rc.fence(fb, FM_S | FM_E), 0, 6, 8);
            rc.put(rc.fence(fb, FM_S | FM_W), 6, 6, 8);
            rc.fill(1, 6, 8, 5, 6, 8, we);
            rc.put(rc.fence(fb, FM_E), 1, 7, 8);
            rc.fill(2, 7, 8, 4, 7, 8, we);
            rc.put(rc.fence(fb, FM_W), 5, 7, 8);
            rc.put(rc.fence(fb, FM_E), 2, 8, 8);
            rc.put(rc.fence(fb, FM_W | FM_E), 3, 8, 8);
            rc.put(rc.fence(fb, FM_W), 4, 8, 8);
            rc.put(rc.sc(SC_SPAWNER), 3, 5, 5);
            let mut x = 0;
            while x <= 6 {
                let mut z = 0;
                while z <= 6 {
                    f_column(rc, x, z, bricks);
                    z += 1;
                }
                x += 1;
            }
        }
        FK_ROOM_CROSSING => {
            rc.fill(0, 0, 0, 6, 1, 6, bricks);
            rc.fill(0, 2, 0, 6, 7, 6, cave_air());
            rc.fill(0, 2, 0, 1, 6, 0, bricks);
            rc.fill(0, 2, 6, 1, 6, 6, bricks);
            rc.fill(5, 2, 0, 6, 6, 0, bricks);
            rc.fill(5, 2, 6, 6, 6, 6, bricks);
            rc.fill(0, 2, 0, 0, 6, 1, bricks);
            rc.fill(0, 2, 5, 0, 6, 6, bricks);
            rc.fill(6, 2, 0, 6, 6, 1, bricks);
            rc.fill(6, 2, 5, 6, 6, 6, bricks);
            rc.fill(2, 6, 0, 4, 6, 0, bricks);
            rc.fill(2, 5, 0, 4, 5, 0, we);
            rc.fill(2, 6, 6, 4, 6, 6, bricks);
            rc.fill(2, 5, 6, 4, 5, 6, we);
            rc.fill(0, 6, 2, 0, 6, 4, bricks);
            rc.fill(0, 5, 2, 0, 5, 4, ns);
            rc.fill(6, 6, 2, 6, 6, 4, bricks);
            rc.fill(6, 5, 2, 6, 5, 4, ns);
            let mut x = 0;
            while x <= 6 {
                let mut z = 0;
                while z <= 6 {
                    f_column(rc, x, z, bricks);
                    z += 1;
                }
                x += 1;
            }
        }
        FK_STAIRS_ROOM => {
            rc.fill(0, 0, 0, 6, 1, 6, bricks);
            rc.fill(0, 2, 0, 6, 10, 6, cave_air());
            rc.fill(0, 2, 0, 1, 8, 0, bricks);
            rc.fill(5, 2, 0, 6, 8, 0, bricks);
            rc.fill(0, 2, 1, 0, 8, 6, bricks);
            rc.fill(6, 2, 1, 6, 8, 6, bricks);
            rc.fill(1, 2, 6, 5, 8, 6, bricks);
            rc.fill(0, 3, 2, 0, 5, 4, ns);
            rc.fill(6, 3, 2, 6, 5, 2, ns);
            rc.fill(6, 3, 4, 6, 5, 4, ns);
            rc.put(bricks, 5, 2, 5);
            rc.fill(4, 2, 5, 4, 3, 5, bricks);
            rc.fill(3, 2, 5, 3, 4, 5, bricks);
            rc.fill(2, 2, 5, 2, 5, 5, bricks);
            rc.fill(1, 2, 5, 1, 6, 5, bricks);
            rc.fill(1, 7, 1, 5, 7, 4, bricks);
            rc.fill(6, 8, 2, 6, 8, 4, cave_air());
            rc.fill(2, 6, 0, 4, 8, 0, bricks);
            rc.fill(2, 5, 0, 4, 5, 0, we);
            let mut x = 0;
            while x <= 6 {
                let mut z = 0;
                while z <= 6 {
                    f_column(rc, x, z, bricks);
                    z += 1;
                }
                x += 1;
            }
        }
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// Woodland mansion (grid algorithm from Horizon's MansionGrid; palette vanilla)
// ---------------------------------------------------------------------------
const CORRIDOR_FLAG: i32 = 1 << 23;
const STAIRS_FLAG: i32 = 1 << 22;
const DOOR_FLAG: i32 = 1 << 21;
const ORIGIN_FLAG: i32 = 1 << 20;
const ROOM_1X1: i32 = 1 << 16;
const ROOM_1X2: i32 = 1 << 17;
const ROOM_2X2: i32 = 1 << 18;
const TYPE_MASK: i32 = 0xF0000;
const ID_MASK: i32 = 0xFFFF;
const MCELL: i32 = 8;
const MFOOT: i32 = 88;

const MK_ENTRANCE: i32 = 0;
const MK_ROOM: i32 = 1;
const MK_CORRIDOR: i32 = 2;
const MK_ROOF: i32 = 3;

#[derive(Clone, Copy)]
struct Grid {
    c: [i32; 121],
    out: i32,
}
impl Grid {
    fn new(out: i32) -> Grid {
        Grid { c: [0; 121], out }
    }
    fn get(&self, x: i32, y: i32) -> i32 {
        if x < 0 || x > 10 || y < 0 || y > 10 {
            self.out
        } else {
            self.c[(y * 11 + x) as usize]
        }
    }
    fn set(&mut self, x: i32, y: i32, v: i32) {
        if x >= 0 && x <= 10 && y >= 0 && y <= 10 {
            self.c[(y * 11 + x) as usize] = v;
        }
    }
    fn set_if(&mut self, x: i32, y: i32, ifv: i32, v: i32) {
        if self.get(x, y) == ifv {
            self.set(x, y, v);
        }
    }
    fn fill(&mut self, x0: i32, y0: i32, x1: i32, y1: i32, v: i32) {
        let mut y = y0;
        while y <= y1 {
            let mut x = x0;
            while x <= x1 {
                self.set(x, y, v);
                x += 1;
            }
            y += 1;
        }
    }
}

fn is_house(v: i32) -> bool {
    v >= 1 && v <= 4
}
fn step(d: i32) -> (i32, i32) {
    match d & 3 {
        0 => (0, -1),
        1 => (1, 0),
        2 => (0, 1),
        _ => (-1, 0),
    }
}
fn from_2d(v: i32) -> i32 {
    match v & 3 {
        0 => S_DIR,
        1 => W_DIR,
        2 => N_DIR,
        _ => E_DIR,
    }
}
fn opp(d: i32) -> i32 {
    (d + 2) & 3
}
fn cw(d: i32) -> i32 {
    (d + 1) & 3
}
fn ccw(d: i32) -> i32 {
    (d + 3) & 3
}

fn m_corridor(g: &mut Grid, r: &mut JR, x: i32, y: i32, heading: i32, depth: i32) {
    if depth <= 0 {
        return;
    }
    let (hx, hz) = step(heading);
    g.set(x, y, 1);
    g.set_if(x + hx, y + hz, 0, 1);
    let mut k = 0;
    while k < 8 {
        let next = from_2d(r.next_int(4));
        if next != opp(heading) && (next != E_DIR || !r.next_bool()) {
            let (dx, dz) = step(next);
            let nx = x + hx;
            let ny = y + hz;
            if g.get(nx + dx, ny + dz) == 0 && g.get(nx + 2 * dx, ny + 2 * dz) == 0 {
                m_corridor(g, r, nx + dx, ny + dz, next, depth - 1);
                break;
            }
        }
        k += 1;
    }
    let (cx, cz) = step(cw(heading));
    let (ax, az) = step(ccw(heading));
    let marks = [
        (x + cx, y + cz), (x + ax, y + az), (x + hx + cx, y + hz + cz),
        (x + hx + ax, y + hz + az), (x + 2 * hx, y + 2 * hz), (x + 2 * cx, y + 2 * cz),
        (x + 2 * ax, y + 2 * az),
    ];
    let mut i = 0;
    while i < marks.len() {
        g.set_if(marks[i].0, marks[i].1, 0, 2);
        i += 1;
    }
}

fn m_clean_edges(g: &mut Grid) -> bool {
    let mut changed = false;
    let mut y = 0;
    while y < 11 {
        let mut x = 0;
        while x < 11 {
            if g.get(x, y) == 0 {
                let mut n = 0;
                let mut d = 0;
                while d < 4 {
                    let (dx, dz) = step(d);
                    if is_house(g.get(x + dx, y + dz)) {
                        n += 1;
                    }
                    d += 1;
                }
                if n >= 3 {
                    g.set(x, y, 2);
                    changed = true;
                } else if n == 2 {
                    let mut dg = 0;
                    let diag = [(-1, -1), (1, -1), (-1, 1), (1, 1)];
                    let mut i = 0;
                    while i < 4 {
                        if is_house(g.get(x + diag[i].0, y + diag[i].1)) {
                            dg += 1;
                        }
                        i += 1;
                    }
                    if dg <= 1 {
                        g.set(x, y, 2);
                        changed = true;
                    }
                }
            }
            x += 1;
        }
        y += 1;
    }
    changed
}

fn m_edges_to(g: &Grid, x: i32, y: i32, v: i32) -> bool {
    let mut d = 0;
    while d < 4 {
        let (dx, dz) = step(d);
        if g.get(x + dx, y + dz) == v {
            return true;
        }
        d += 1;
    }
    false
}

fn m_identify_rooms(from: &Grid, rooms: &mut Grid, r: &mut JR) {
    let mut pos: Vec<(i32, i32)> = Vec::new();
    let mut y = 0;
    while y < 11 {
        let mut x = 0;
        while x < 11 {
            if from.get(x, y) == 2 {
                pos.push((x, y));
            }
            x += 1;
        }
        y += 1;
    }
    let mut i = pos.len() as i32;
    while i >= 2 {
        let j = r.next_int(i) as usize;
        let j = j % pos.len();
        pos.swap((i - 1) as usize, j);
        i -= 1;
    }
    let mut id = 10;
    for &(x, y) in &pos {
        if rooms.get(x, y) != 0 {
            continue;
        }
        let free = |dx: i32, dy: i32, rm: &Grid| rm.get(x + dx, y + dy) == 0 && from.get(x + dx, y + dy) == 2;
        let mut x0 = x;
        let mut y0 = y;
        let mut x1 = x;
        let mut y1 = y;
        let kind;
        if free(1, 0, rooms) && free(0, 1, rooms) && free(1, 1, rooms) {
            x1 += 1;
            y1 += 1;
            kind = ROOM_2X2;
        } else if free(-1, 0, rooms) && free(0, 1, rooms) && free(-1, 1, rooms) {
            x0 -= 1;
            y1 += 1;
            kind = ROOM_2X2;
        } else if free(-1, 0, rooms) && free(0, -1, rooms) && free(-1, -1, rooms) {
            x0 -= 1;
            y0 -= 1;
            kind = ROOM_2X2;
        } else if free(1, 0, rooms) {
            x1 += 1;
            kind = ROOM_1X2;
        } else if free(0, 1, rooms) {
            y1 += 1;
            kind = ROOM_1X2;
        } else if free(-1, 0, rooms) {
            x0 -= 1;
            kind = ROOM_1X2;
        } else if free(0, -1, rooms) {
            y0 -= 1;
            kind = ROOM_1X2;
        } else {
            kind = ROOM_1X1;
        }
        let mut door_x = if r.next_bool() { x0 } else { x1 };
        let mut door_y = if r.next_bool() { y0 } else { y1 };
        let mut door_flag = true;
        if !m_edges_to(from, door_x, door_y, 1) {
            door_x = if door_x == x0 { x1 } else { x0 };
            if !m_edges_to(from, door_x, door_y, 1) {
                door_y = if door_y == y0 { y1 } else { y0 };
                if !m_edges_to(from, door_x, door_y, 1) {
                    door_x = if door_x == x0 { x1 } else { x0 };
                    if !m_edges_to(from, door_x, door_y, 1) {
                        door_flag = false;
                        door_x = x0;
                        door_y = y0;
                    }
                }
            }
        }
        let mut yy = y0;
        while yy <= y1 {
            let mut xx = x0;
            while xx <= x1 {
                let mut v = kind | id;
                if xx == door_x && yy == door_y {
                    v |= ORIGIN_FLAG;
                    if door_flag {
                        v |= DOOR_FLAG;
                    }
                }
                rooms.set(xx, yy, v);
                xx += 1;
            }
            yy += 1;
        }
        id += 1;
    }
}

fn m_setup_third(base: &Grid, rooms1: &mut Grid, rooms2: &mut Grid, third: &mut Grid, r: &mut JR) {
    let mut pot: Vec<(i32, i32)> = Vec::new();
    let mut y = 0;
    while y < 11 {
        let mut x = 0;
        while x < 11 {
            let d = rooms1.get(x, y);
            if (d & TYPE_MASK) == ROOM_1X2 && (d & DOOR_FLAG) != 0 {
                pot.push((x, y));
            }
            x += 1;
        }
        y += 1;
    }
    if pot.is_empty() {
        third.fill(0, 0, 11, 11, 5);
        return;
    }
    let (rx, ry) = pot[r.next_int(pot.len() as i32) as usize];
    let data = rooms1.get(rx, ry);
    rooms1.set(rx, ry, data | STAIRS_FLAG);
    let id = data & ID_MASK;
    let mut dir = -1;
    let mut sdx = 0;
    let mut sdz = 0;
    let mut d = 0;
    while d < 4 {
        let (sx, sz) = step(d);
        let v = rooms1.get(rx + sx, ry + sz);
        if (v & ID_MASK) == id && (v & ID_MASK) != 0 {
            dir = d;
            sdx = sx;
            sdz = sz;
            break;
        }
        d += 1;
    }
    if dir < 0 {
        third.fill(0, 0, 11, 11, 5);
        rooms1.set(rx, ry, data);
        return;
    }
    let ex = rx + sdx;
    let ey = ry + sdz;
    let mut yy = 0;
    while yy < 11 {
        let mut xx = 0;
        while xx < 11 {
            if !is_house(base.get(xx, yy)) {
                third.set(xx, yy, 5);
            } else if xx == rx && yy == ry {
                third.set(xx, yy, 3);
            } else if xx == ex && yy == ey {
                third.set(xx, yy, 3);
                rooms2.set(xx, yy, CORRIDOR_FLAG);
            }
            xx += 1;
        }
        yy += 1;
    }
    let mut cors: Vec<i32> = Vec::new();
    let mut d = 0;
    while d < 4 {
        let (sx, sz) = step(d);
        if third.get(ex + sx, ey + sz) == 0 {
            cors.push(d);
        }
        d += 1;
    }
    if cors.is_empty() {
        third.fill(0, 0, 11, 11, 5);
        rooms1.set(rx, ry, data);
        return;
    }
    let d = cors[r.next_int(cors.len() as i32) as usize];
    let (sx, sz) = step(d);
    m_corridor(third, r, ex + sx, ey + sz, d, 4);
    while m_clean_edges(third) {}
}

// mansion footprint local (0..87) -> rotated offset within the footprint bbox
fn m_rel(rot: i32, lx: i32, lz: i32) -> (i32, i32) {
    match rot & 3 {
        0 => (lx, lz),
        1 => (MFOOT - 1 - lz, lx),
        2 => (MFOOT - 1 - lx, MFOOT - 1 - lz),
        _ => (lz, MFOOT - 1 - lx),
    }
}

#[allow(clippy::too_many_arguments)]
fn m_place(pieces: &mut Vec<Piece>, rot: i32, mx0: i32, y0: i32, mz0: i32, lx0: i32, ly0: i32, lz0: i32, lx1: i32, ly1: i32, lz1: i32, kind: i32, name: &str) {
    let c1 = m_rel(rot, lx0, lz0);
    let c2 = m_rel(rot, lx1, lz0);
    let c3 = m_rel(rot, lx0, lz1);
    let c4 = m_rel(rot, lx1, lz1);
    let minx = c1.0.min(c2.0).min(c3.0).min(c4.0);
    let maxx = c1.0.max(c2.0).max(c3.0).max(c4.0);
    let minz = c1.1.min(c2.1).min(c3.1).min(c4.1);
    let maxz = c1.1.max(c2.1).max(c3.1).max(c4.1);
    let bb = BBox::new(mx0 + minx, y0 + ly0, mz0 + minz, mx0 + maxx, y0 + ly1, mz0 + maxz);
    let p = Piece::new(TY_MANSION, kind, name, 0, rot, 0, bb);
    pieces.push(p);
}

fn m_outer_mask(g: &Grid, x: i32, y: i32) -> i32 {
    let mut m = 0;
    let mut d = 0;
    while d < 4 {
        let (dx, dz) = step(d);
        if !is_house(g.get(x + dx, y + dz)) {
            m |= 1 << d;
        }
        d += 1;
    }
    m
}

unsafe fn gen_mansion(ctx: i32, cx: i32, cz: i32) -> Result<Option<StartBuild>, i32> {
    if potential_chunk(80, 20, 10387319, true, cx, cz) != (cx, cz) {
        return Ok(None);
    }
    let Some(b) = get_biome_chunk(ctx, cx, cz, 16) else { return Err(2); };
    if !tag_has(TAG_MANSION, b) {
        return Ok(None);
    }
    let mut r = JR::new();
    r.set_large_feature_seed(S2_SEED, cx, cz);
    let rot = r.next_int(4);
    let sx = cx * 16 + 7;
    let sz = cz * 16 + 7;
    let (dx, dz) = match rot {
        0 => (5, 5),
        1 => (-5, 5),
        2 => (-5, -5),
        _ => (5, -5),
    };
    let cols = [(sx, sz), (sx + dx, sz), (sx, sz + dz), (sx + dx, sz + dz)];
    let mut ymin = i32::MAX;
    let mut i = 0;
    while i < 4 {
        let colx = cols[i].0;
        let colz = cols[i].1;
        let Some(hidx) = get_heights(ctx, colx >> 4, colz >> 4, 0) else { return Err(2); };
        let h = height_of(hidx, colx & 15, colz & 15);
        if h < ymin {
            ymin = h;
        }
        i += 1;
    }
    if ymin < 60 {
        return Ok(None);
    }
    let y0 = ymin;

    // grid
    let ex = 7;
    let ey = 4;
    let mut base = Grid::new(5);
    base.fill(ex, ey, ex + 1, ey + 1, 3);
    base.fill(ex - 1, ey, ex - 1, ey + 1, 2);
    base.fill(ex + 2, ey - 2, ex + 3, ey + 3, 5);
    base.fill(ex + 1, ey - 2, ex + 1, ey - 1, 1);
    base.fill(ex + 1, ey + 2, ex + 1, ey + 3, 1);
    base.set(ex - 1, ey - 1, 1);
    base.set(ex - 1, ey + 2, 1);
    base.fill(0, 0, 11, 1, 5);
    base.fill(0, 9, 11, 11, 5);
    m_corridor(&mut base, &mut r, ex, ey - 2, W_DIR, 6);
    m_corridor(&mut base, &mut r, ex, ey + 3, W_DIR, 6);
    m_corridor(&mut base, &mut r, ex - 2, ey - 1, W_DIR, 3);
    m_corridor(&mut base, &mut r, ex - 2, ey + 2, W_DIR, 3);
    while m_clean_edges(&mut base) {}
    let mut rooms = [Grid::new(5), Grid::new(5), Grid::new(5)];
    m_identify_rooms(&base, &mut rooms[0], &mut r);
    m_identify_rooms(&base, &mut rooms[1], &mut r);
    rooms[0].fill(ex + 1, ey, ex + 1, ey + 1, CORRIDOR_FLAG);
    rooms[1].fill(ex + 1, ey, ex + 1, ey + 1, CORRIDOR_FLAG);
    let mut third = Grid::new(5);
    {
        let mut rooms1 = rooms[1];
        let mut rooms2 = rooms[2];
        m_setup_third(&base, &mut rooms1, &mut rooms2, &mut third, &mut r);
        rooms[1] = rooms1;
        rooms[2] = rooms2;
    }
    m_identify_rooms(&third, &mut rooms[2], &mut r);

    // anchor: footprint centre local (44,44) at the chunk start point
    let (gx, gz) = m_rel(rot, 44, 44);
    let mx0 = sx - gx;
    let mz0 = sz - gz;
    let mut pieces: Vec<Piece> = Vec::new();
    // entrance room
    m_place(&mut pieces, rot, mx0, y0, mz0, 7 * MCELL, 0, 4 * MCELL, 8 * MCELL + 7, 7, 5 * MCELL + 7, MK_ENTRANCE, "mansion_entrance");

    let grids = [base, base, third];
    let mut floor = 0;
    while floor < 3 {
        let g = grids[floor as usize];
        let rg = rooms[floor as usize];
        let mut cy = 0;
        while cy < 11 {
            let mut cxi = 0;
            while cxi < 11 {
                let v = g.get(cxi, cy);
                let data = rg.get(cxi, cy);
                let lx = cxi * MCELL;
                let lz = cy * MCELL;
                let ly = floor * 8;
                if floor == 0 && v == 3 && (cxi == 7 || cxi == 8) && (cy == 4 || cy == 5) {
                    // entrance foyer, covered by the entrance piece
                } else if v == 1 || ((data & CORRIDOR_FLAG) != 0 && v != 2) || (floor == 2 && v == 3) || (v == 3 && floor < 2) {
                    let mask = m_outer_mask(&g, cxi, cy);
                    m_place(&mut pieces, rot, mx0, y0, mz0, lx, ly, lz, lx + 7, ly + 7, lz + 7, MK_CORRIDOR, "corridor_floor");
                    let last = pieces.len() - 1;
                    pieces[last].f0 = floor;
                    pieces[last].f1 = mask;
                } else if v == 2 && (data & ORIGIN_FLAG) != 0 {
                    let kind = data & TYPE_MASK;
                    let id = data & ID_MASK;
                    let mut x0 = cxi;
                    let mut x1 = cxi;
                    let mut z0 = cy;
                    let mut z1 = cy;
                    let mut yy = 0;
                    while yy < 11 {
                        let mut xx = 0;
                        while xx < 11 {
                            let d2 = rg.get(xx, yy);
                            if (d2 & ID_MASK) == id && (d2 & TYPE_MASK) == kind && d2 != 0 {
                                if xx < x0 { x0 = xx; }
                                if xx > x1 { x1 = xx; }
                                if yy < z0 { z0 = yy; }
                                if yy > z1 { z1 = yy; }
                            }
                            xx += 1;
                        }
                        yy += 1;
                    }
                    // door side: neighbour of the origin cell that is corridor or a different room
                    let mut ddir = 4;
                    let mut d = 0;
                    while d < 4 {
                        let (sx2, sz2) = step(d);
                        let nx = cxi + sx2;
                        let nz = cy + sz2;
                        let nv = g.get(nx, nz);
                        let nd = rg.get(nx, nz);
                        if nv == 1 || (nd & CORRIDOR_FLAG) != 0 || !is_house(nv) || ((nd & ID_MASK) != id && nv == 2) {
                            ddir = d;
                            break;
                        }
                        d += 1;
                    }
                    let mut mask = 0;
                    let mut xx = x0;
                    while xx <= x1 {
                        if !is_house(g.get(xx, z0 - 1)) { mask |= 1 << N_DIR; }
                        if !is_house(g.get(xx, z1 + 1)) { mask |= 1 << S_DIR; }
                        xx += 1;
                    }
                    let mut zz = z0;
                    while zz <= z1 {
                        if !is_house(g.get(x0 - 1, zz)) { mask |= 1 << W_DIR; }
                        if !is_house(g.get(x1 + 1, zz)) { mask |= 1 << E_DIR; }
                        zz += 1;
                    }
                    m_place(&mut pieces, rot, mx0, y0, mz0, x0 * MCELL, ly, z0 * MCELL, x1 * MCELL + 7, ly + 7, z1 * MCELL + 7, MK_ROOM, "mansion_room");
                    let last = pieces.len() - 1;
                    pieces[last].f0 = (kind >> 16) & 0xf;
                    pieces[last].f1 = ddir;
                    let stairs = if (data & STAIRS_FLAG) != 0 { 1 } else { 0 };
                    pieces[last].f2 = mask | (stairs << 4) | (floor << 5);
                }
                cxi += 1;
            }
            cy += 1;
        }
        floor += 1;
    }
    // roof over the house footprint
    let mut hx0 = 11;
    let mut hx1 = -1;
    let mut hz0 = 11;
    let mut hz1 = -1;
    let mut yy = 0;
    while yy < 11 {
        let mut xx = 0;
        while xx < 11 {
            if is_house(base.get(xx, yy)) {
                if xx < hx0 { hx0 = xx; }
                if xx > hx1 { hx1 = xx; }
                if yy < hz0 { hz0 = yy; }
                if yy > hz1 { hz1 = yy; }
            }
            xx += 1;
        }
        yy += 1;
    }
    if hx1 >= hx0 && hz1 >= hz0 {
        m_place(&mut pieces, rot, mx0, y0, mz0, hx0 * MCELL, 24, hz0 * MCELL, hx1 * MCELL + 7, 26, hz1 * MCELL + 7, MK_ROOF, "roof");
    }
    let bb = BBox::new(mx0, y0, mz0, mx0 + MFOOT - 1, y0 + 26, mz0 + MFOOT - 1);
    Ok(Some(StartBuild { ty: TY_MANSION, bb, pieces }))
}

// ---- mansion block geometry ------------------------------------------------
#[allow(clippy::too_many_arguments)]
unsafe fn m_wall(rc: &mut RC, horizontal: bool, a: i32, b: i32, fixed: i32, floor: i32, window_row: bool, door: bool, inward: i32) {
    let l = b - a + 1;
    if l <= 0 {
        return;
    }
    let mid = l / 2;
    let mut k = 0;
    while k < l {
        let pos = a + k;
        let (x, z) = if horizontal { (pos, fixed) } else { (fixed, pos) };
        let corner = k == 0 || k == l - 1;
        let door_open = door && k >= mid - 1 && k <= mid + 1;
        let mut y = 0;
        while y < 8 {
            if door_open && y >= 1 && y <= 4 {
                if k == mid && (y == 1 || y == 2) {
                    let st = rc.door(DF_DARK_OAK, inward, y == 2);
                    rc.put(st, x, y, z);
                }
                y += 1;
                continue;
            }
            let st = if corner {
                rc.sc(SC_DARK_OAK_LOG)
            } else if y <= 1 {
                rc.sc(SC_COBBLESTONE)
            } else if window_row && (y == 3 || y == 4) && (k % 2 == 1) {
                rc.fence(FF_GLASS_PANE, 0)
            } else if floor == 0 && (k % 3 == 0) {
                rc.sc(SC_BIRCH_PLANKS)
            } else if floor == 0 {
                rc.sc(SC_DARK_OAK_PLANKS)
            } else {
                rc.sc(SC_DARK_OAK_PLANKS)
            };
            rc.put(st, x, y, z);
            y += 1;
        }
        if !door_open && (k == 1 || k == l - 2) {
            let st = rc.wall_torch(inward);
            rc.put(st, x, 4, z);
        }
        k += 1;
    }
}

unsafe fn m_paint_side(rc: &mut RC, side: i32, w: i32, d: i32, floor: i32, window_row: bool, door: bool) {
    match side {
        N_DIR => m_wall(rc, true, 0, w - 1, 0, floor, window_row, door, S_DIR),
        S_DIR => m_wall(rc, true, 0, w - 1, d - 1, floor, window_row, door, N_DIR),
        W_DIR => m_wall(rc, false, 0, d - 1, 0, floor, window_row, door, E_DIR),
        _ => m_wall(rc, false, 0, d - 1, w - 1, floor, window_row, door, W_DIR),
    }
}

unsafe fn render_mansion(rc: &mut RC) {
    let kind = rc.p.kind;
    match kind {
        MK_CORRIDOR => {
            let floor = rc.p.f0;
            let mask = rc.p.f1;
            let dpl = rc.sc(SC_DARK_OAK_PLANKS);
            let oak = rc.sc(SC_OAK_PLANKS);
            let mut z = 0;
            while z < 8 {
                let mut x = 0;
                while x < 8 {
                    let st = if floor == 0 && rc.rng.next_float() < 0.35 { oak } else { dpl };
                    rc.put(st, x, 0, z);
                    rc.put(dpl, x, 7, z);
                    x += 1;
                }
                z += 1;
            }
            let carpet = if floor == 0 {
                rc.sc(SC_RED_CARPET)
            } else {
                rc.sc(SC_WHITE_CARPET)
            };
            rc.fill(3, 1, 3, 4, 1, 4, carpet);
            let mut s = 0;
            while s < 4 {
                if mask & (1 << s) != 0 {
                    m_paint_side(rc, s, 8, 8, floor, floor >= 1, false);
                }
                s += 1;
            }
        }
        MK_ROOM => {
            let rtype = rc.p.f0;
            let ddir = rc.p.f1;
            let f2 = rc.p.f2;
            let floor = f2 >> 5;
            let stairs = (f2 >> 4) & 1;
            let w = rc.w;
            let d = rc.d;
            let dpl = rc.sc(SC_DARK_OAK_PLANKS);
            let birch = rc.sc(SC_BIRCH_PLANKS);
            let mut z = 0;
            while z < d {
                let mut x = 0;
                while x < w {
                    let st = if floor == 0 && (x + z) % 5 == 0 { birch } else { dpl };
                    rc.put(st, x, 0, z);
                    rc.put(dpl, x, 7, z);
                    x += 1;
                }
                z += 1;
            }
            let mut s = 0;
            while s < 4 {
                m_paint_side(rc, s, w, d, floor, floor >= 1, s == ddir);
                s += 1;
            }
            // contents (deterministic: rng draws only)
            let roll = rc.rng.next_int(4);
            let cx = w / 2;
            let cz = d / 2;
            if rtype == 1 {
                if roll == 0 {
                    rc.put(rc.sc(SC_CHEST), cx, 1, cz);
                } else if roll == 1 {
                    rc.put(rc.sc(SC_COBWEB), 1, 2, 1);
                    rc.put(rc.sc(SC_COBWEB), w - 2, 2, d - 2);
                } else if roll == 2 {
                    rc.put(rc.sc(SC_ALLIUM), cx, 1, cz);
                } else if roll == 3 && floor > 0 {
                    rc.put(rc.sc(SC_WHITE_CANDLE), cx, 1, cz);
                }
            } else if rtype == 2 {
                if roll == 0 {
                    rc.put(rc.sc(SC_CHEST), cx, 1, cz);
                } else if roll == 1 {
                    rc.put(rc.sc(SC_ROSE_BUSH), 2, 1, 2);
                    rc.put(rc.sc(SC_ALLIUM), w - 3, 1, d - 3);
                } else if roll == 2 {
                    rc.put(rc.sc(SC_YELLOW_WOOL), cx, 1, cz);
                }
                if stairs != 0 {
                    let ss = rc.stair(SF_DARK_OAK, N_DIR);
                    rc.put(ss, cx, 1, d - mid_room(d));
                }
            } else {
                let r = rc.sc(SC_RED_CARPET);
                let wh = rc.sc(SC_WHITE_CARPET);
                let mut zz = 2;
                while zz < d - 2 {
                    let mut xx = 2;
                    while xx < w - 2 {
                        let st = if ((xx + zz) & 1) == 0 { r } else { wh };
                        rc.put(st, xx, 1, zz);
                        xx += 1;
                    }
                    zz += 1;
                }
                if roll == 0 {
                    rc.put(rc.sc(SC_CHEST), cx, 1, cz);
                } else if roll == 1 {
                    let b = rc.sc(SC_BLACK_WOOL);
                    rc.fill(2, 1, 2, 3, 1, 3, b);
                }
            }
        }
        MK_ENTRANCE => {
            let cob = rc.sc(SC_COBBLESTONE);
            let dpl = rc.sc(SC_DARK_OAK_PLANKS);
            let sb = rc.sc(SC_STONE_BRICKS);
            let carpet = rc.sc(SC_RED_CARPET);
            rc.fill(0, 0, 0, 15, 0, 15, cob);
            rc.fill(2, 0, 2, 13, 0, 13, sb);
            rc.fill(3, 0, 7, 12, 0, 8, dpl);
            rc.fill(6, 1, 6, 9, 1, 9, carpet);
            let log = rc.sc(SC_DARK_OAK_LOG);
            let mut i = 0;
            while i < 4 {
                let px = if i & 1 == 0 { 0 } else { 15 };
                let pz = if i & 2 == 0 { 0 } else { 15 };
                let mut y = 0;
                while y < 8 {
                    rc.put(log, px, y, pz);
                    y += 1;
                }
                let dir = if pz == 0 { 2 } else { 0 };
                let t = rc.wall_torch(dir);
                rc.put(t, px, 6, if pz == 0 { 1 } else { 14 });
                i += 1;
            }
            rc.fill(0, 7, 0, 15, 7, 15, dpl);
        }
        MK_ROOF => {
            let dpl = rc.sc(SC_DARK_OAK_PLANKS);
            let slab = rc.sc(SC_DARK_OAK_SLAB);
            let leaves = rc.sc(SC_DARK_OAK_LEAVES);
            let w = rc.w;
            let d = rc.d;
            rc.fill(0, 0, 0, w - 1, 0, d - 1, dpl);
            rc.fill(0, 1, 0, w - 1, 1, d - 1, dpl);
            let sn = rc.stair(SF_DARK_OAK, N_DIR);
            let ss = rc.stair(SF_DARK_OAK, S_DIR);
            let sw = rc.stair(SF_DARK_OAK, W_DIR);
            let se = rc.stair(SF_DARK_OAK, E_DIR);
            let mut x = 0;
            while x < w {
                rc.put(sn, x, 2, 0);
                rc.put(ss, x, 2, d - 1);
                x += 1;
            }
            let mut z = 0;
            while z < d {
                rc.put(sw, 0, 2, z);
                rc.put(se, w - 1, 2, z);
                z += 1;
            }
            rc.fill(1, 2, 1, w - 2, 2, d - 2, slab);
            rc.put(leaves, 0, 2, 0);
            rc.put(leaves, w - 1, 2, 0);
            rc.put(leaves, 0, 2, d - 1);
            rc.put(leaves, w - 1, 2, d - 1);
            let torch = rc.sc(SC_TORCH);
            let mut gz = 2;
            while gz < d {
                let mut gx = 2;
                while gx < w {
                    rc.put(torch, gx, 3, gz);
                    gx += 4;
                }
                gz += 4;
            }
        }
        _ => {}
    }
}

fn mid_room(d: i32) -> i32 {
    if d > 3 { 2 } else { 0 }
}

// ---------------------------------------------------------------------------
// End city (assembly from Horizon; template sizes are estimates)
// ---------------------------------------------------------------------------
const EK_FLOOR: i32 = 0;
const EK_ROOF: i32 = 1;
const EK_TOWER_BASE: i32 = 2;
const EK_TOWER_PIECE: i32 = 3;
const EK_TOWER_TOP: i32 = 4;
const EK_BRIDGE_PIECE: i32 = 5;
const EK_BRIDGE_END: i32 = 6;
const EK_BRIDGE_STEEP: i32 = 7;
const EK_BRIDGE_GENTLE: i32 = 8;
const EK_FAT_BASE: i32 = 9;
const EK_FAT_MID: i32 = 10;
const EK_FAT_TOP: i32 = 11;
const EK_SHIP: i32 = 12;

const EC_HOUSE_TOWER: i32 = 0;
const EC_TOWER: i32 = 1;
const EC_TOWER_BRIDGE: i32 = 2;
const EC_FAT_TOWER: i32 = 3;

fn ec_size(name: &str) -> (i32, i32, i32) {
    if name == "base_floor" {
        (7, 4, 7)
    } else if name == "base_roof" {
        (9, 4, 9)
    } else if name == "second_floor_1" || name == "second_floor_2" {
        (9, 4, 9)
    } else if name == "second_roof" {
        (11, 4, 11)
    } else if name == "third_floor_1" || name == "third_floor_2" {
        (11, 4, 11)
    } else if name == "third_roof" {
        (13, 4, 13)
    } else if name == "tower_base" {
        (7, 7, 7)
    } else if name == "tower_piece" {
        (7, 4, 7)
    } else if name == "tower_top" {
        (9, 5, 9)
    } else if name == "bridge_piece" || name == "bridge_end" {
        (5, 3, 5)
    } else if name == "bridge_steep_stairs" || name == "bridge_gentle_stairs" {
        (5, 4, 5)
    } else if name == "fat_tower_base" || name == "fat_tower_middle" {
        (13, 4, 13)
    } else if name == "fat_tower_top" {
        (17, 7, 17)
    } else if name == "ship" {
        (13, 10, 28)
    } else {
        (7, 4, 7)
    }
}

fn ec_kind_of(name: &str) -> i32 {
    if name == "base_roof" || name == "second_roof" || name == "third_roof" {
        EK_ROOF
    } else if name == "tower_base" {
        EK_TOWER_BASE
    } else if name == "tower_piece" {
        EK_TOWER_PIECE
    } else if name == "tower_top" {
        EK_TOWER_TOP
    } else if name == "bridge_piece" {
        EK_BRIDGE_PIECE
    } else if name == "bridge_end" {
        EK_BRIDGE_END
    } else if name == "bridge_steep_stairs" {
        EK_BRIDGE_STEEP
    } else if name == "bridge_gentle_stairs" {
        EK_BRIDGE_GENTLE
    } else if name == "fat_tower_base" {
        EK_FAT_BASE
    } else if name == "fat_tower_middle" {
        EK_FAT_MID
    } else if name == "fat_tower_top" {
        EK_FAT_TOP
    } else if name == "ship" {
        EK_SHIP
    } else {
        EK_FLOOR
    }
}

fn ec_t(x: i32, y: i32, z: i32, rot: i32) -> (i32, i32, i32) {
    match rot & 3 {
        0 => (x, y, z),
        1 => (-z, y, x),
        2 => (-x, y, -z),
        _ => (z, y, -x),
    }
}

fn ec_pos(p: &Piece) -> (i32, i32, i32) {
    let px = if p.rot & 1 == 1 { p.bb.x1 } else { p.bb.x0 };
    let pz = if p.rot & 2 == 2 { p.bb.z1 } else { p.bb.z0 };
    (px, p.bb.y0, pz)
}

struct EcState {
    pieces: Vec<Piece>,
    ship: bool,
}

fn ec_push(st: &mut EcState, name: &str, pos: (i32, i32, i32), rot: i32, depth: i32) -> Piece {
    let (w, h, d) = ec_size(name);
    let (dx, _, dz) = ec_t(w - 1, h - 1, d - 1, rot);
    let bb = BBox::new(
        pos.0 + dx.min(0), pos.1, pos.2 + dz.min(0),
        pos.0 + dx.max(0), pos.1 + h - 1, pos.2 + dz.max(0),
    );
    let p = Piece::new(TY_END_CITY, ec_kind_of(name), name, 0, rot & 3, depth, bb);
    st.pieces.push(p);
    p
}

fn ec_add(st: &mut EcState, parent: &Piece, off: (i32, i32, i32), name: &str, rot: i32, depth: i32) -> Piece {
    let (px, py, pz) = ec_pos(parent);
    let (ox, oy, oz) = ec_t(off.0, off.1, off.2, parent.rot);
    ec_push(st, name, (px + ox, py + oy, pz + oz), rot, depth)
}

unsafe fn ec_children(st: &mut EcState, r: &mut JR, section: i32, depth: i32, parent: &Piece, off: (i32, i32, i32)) -> bool {
    if depth > 8 {
        return false;
    }
    ec_generate(st, r, section, depth, parent, off)
}

unsafe fn ec_generate(st: &mut EcState, r: &mut JR, section: i32, depth: i32, parent: &Piece, off: (i32, i32, i32)) -> bool {
    let rot = parent.rot;
    match section {
        EC_HOUSE_TOWER => {
            let last = ec_add(st, parent, off, "base_floor", rot, depth);
            match r.next_int(3) {
                0 => {
                    ec_add(st, &last, (-1, 4, -1), "base_roof", rot, depth);
                    true
                }
                1 => {
                    let l = ec_add(st, &last, (-1, 0, -1), "second_floor_2", rot, depth);
                    let l = ec_add(st, &l, (-1, 8, -1), "second_roof", rot, depth);
                    ec_children(st, r, EC_TOWER, depth + 1, &l, (0, 0, 0))
                }
                _ => {
                    let l = ec_add(st, &last, (-1, 0, -1), "second_floor_2", rot, depth);
                    let l = ec_add(st, &l, (-1, 4, -1), "third_floor_2", rot, depth);
                    let l = ec_add(st, &l, (-1, 8, -1), "third_roof", rot, depth);
                    ec_children(st, r, EC_TOWER, depth + 1, &l, (0, 0, 0))
                }
            }
        }
        EC_TOWER => {
            let x = 3 + r.next_int(2);
            let z = 3 + r.next_int(2);
            let l = ec_add(st, parent, (x, -3, z), "tower_base", rot, depth);
            let mut last = ec_add(st, &l, (0, 7, 0), "tower_piece", rot, depth);
            let mut bridge: Option<Piece> = if r.next_int(3) == 0 { Some(last) } else { None };
            let height = 1 + r.next_int(3);
            let mut i = 0;
            while i < height {
                last = ec_add(st, &last, (0, 4, 0), "tower_piece", rot, depth);
                if i < height - 1 && r.next_bool() {
                    bridge = Some(last);
                }
                i += 1;
            }
            if let Some(b) = bridge {
                let tbl = [(0, 1, -1, 0), (1, 6, -1, 1), (3, 0, -1, 5), (2, 5, -1, 6)];
                let mut k = 0;
                while k < 4 {
                    if r.next_bool() {
                        let start = ec_add(st, &b, (tbl[k].1, tbl[k].2, tbl[k].3), "bridge_end", (rot + tbl[k].0) & 3, depth);
                        ec_children(st, r, EC_TOWER_BRIDGE, depth + 1, &start, (0, 0, 0));
                    }
                    k += 1;
                }
                ec_add(st, &last, (-1, 4, -1), "tower_top", rot, depth);
                true
            } else if depth != 7 {
                ec_children(st, r, EC_FAT_TOWER, depth + 1, &last, (0, 0, 0))
            } else {
                ec_add(st, &last, (-1, 4, -1), "tower_top", rot, depth);
                true
            }
        }
        EC_TOWER_BRIDGE => {
            let len = r.next_int(4) + 1;
            let mut last = ec_add(st, parent, (0, 0, -4), "bridge_piece", rot, depth);
            last.depth = -1;
            let mut next_y = 0;
            let mut k = 0;
            while k < len {
                if r.next_bool() {
                    last = ec_add(st, &last, (0, next_y, -4), "bridge_piece", rot, depth);
                    next_y = 0;
                } else {
                    if r.next_bool() {
                        last = ec_add(st, &last, (0, next_y, -4), "bridge_steep_stairs", rot, depth);
                    } else {
                        last = ec_add(st, &last, (0, next_y, -8), "bridge_gentle_stairs", rot, depth);
                    }
                    next_y = 4;
                }
                k += 1;
            }
            if !st.ship && r.next_int(10 - depth) == 0 {
                let x = -8 + r.next_int(8);
                let z = -70 + r.next_int(10);
                ec_add(st, &last, (x, next_y, z), "ship", rot, depth);
                st.ship = true;
            } else if !ec_children(st, r, EC_HOUSE_TOWER, depth + 1, &last, (-3, next_y + 1, -11)) {
                return false;
            }
            ec_add(st, &last, (4, next_y, 0), "bridge_end", (rot + 2) & 3, depth);
            true
        }
        _ => {
            let mut last = ec_add(st, parent, (-3, 4, -3), "fat_tower_base", rot, depth);
            last = ec_add(st, &last, (0, 4, 0), "fat_tower_middle", rot, depth);
            let mut i = 0;
            while i < 2 && r.next_int(3) != 0 {
                last = ec_add(st, &last, (0, 8, 0), "fat_tower_middle", rot, depth);
                let tbl = [(0, 4, -1, 0), (1, 12, -1, 4), (3, 0, -1, 8), (2, 8, -1, 12)];
                let mut k = 0;
                while k < 4 {
                    if r.next_bool() {
                        let start = ec_add(st, &last, (tbl[k].1, tbl[k].2, tbl[k].3), "bridge_end", (rot + tbl[k].0) & 3, depth);
                        ec_children(st, r, EC_TOWER_BRIDGE, depth + 1, &start, (0, 0, 0));
                    }
                    k += 1;
                }
                i += 1;
            }
            ec_add(st, &last, (-2, 8, -2), "fat_tower_top", rot, depth);
            true
        }
    }
}

unsafe fn gen_end_city(ctx: i32, cx: i32, cz: i32) -> Result<Option<StartBuild>, i32> {
    if potential_chunk(20, 11, 10387313, true, cx, cz) != (cx, cz) {
        return Ok(None);
    }
    let sx = cx * 16 + 7;
    let sz = cz * 16 + 7;
    let Some(biome) = get_biome_point(ctx, sx >> 2, 0, sz >> 2) else { return Err(2); };
    if !tag_has(TAG_END_CITY, biome) {
        return Ok(None);
    }
    let mut r = JR::new();
    r.set_large_feature_seed(S2_SEED, cx, cz);
    let rot = r.next_int(4);
    let (dx, dz) = match rot {
        0 => (5, 5),
        1 => (-5, 5),
        2 => (-5, -5),
        _ => (5, -5),
    };
    let cols = [(sx, sz), (sx + dx, sz), (sx, sz + dz), (sx + dx, sz + dz)];
    let mut ymin = i32::MAX;
    let mut i = 0;
    while i < 4 {
        let colx = cols[i].0;
        let colz = cols[i].1;
        let Some(hidx) = get_heights(ctx, colx >> 4, colz >> 4, 0) else { return Err(2); };
        let h = height_of(hidx, colx & 15, colz & 15);
        if h < ymin {
            ymin = h;
        }
        i += 1;
    }
    if ymin < 60 {
        return Ok(None);
    }
    let mut st = EcState { pieces: Vec::new(), ship: false };
    let p0 = ec_push(&mut st, "base_floor", (sx, ymin, sz), rot, 0);
    let l = ec_add(&mut st, &p0, (-1, 0, -1), "second_floor_1", rot, 0);
    let l = ec_add(&mut st, &l, (-1, 4, -1), "third_floor_1", rot, 0);
    let l = ec_add(&mut st, &l, (-1, 8, -1), "third_roof", rot, 0);
    ec_children(&mut st, &mut r, EC_TOWER, 1, &l, (0, 0, 0));
    let mut bb = st.pieces[0].bb;
    let mut i = 1;
    while i < st.pieces.len() {
        bb.encap(&st.pieces[i].bb);
        i += 1;
    }
    Ok(Some(StartBuild { ty: TY_END_CITY, bb, pieces: st.pieces }))
}

// ---- end city block geometry -----------------------------------------------
unsafe fn ec_room(rc: &mut RC, esb: i32, pur: i32, pil: i32, glass: i32, door_gap: bool) {
    let (w, h, d) = (rc.w, rc.h, rc.d);
    rc.fill(0, 0, 0, w - 1, 0, d - 1, esb);
    rc.fill(0, 1, 0, w - 1, h - 1, 0, pur);
    rc.fill(0, 1, d - 1, w - 1, h - 1, d - 1, pur);
    rc.fill(0, 1, 1, 0, h - 1, d - 2, pur);
    rc.fill(w - 1, 1, 1, w - 1, h - 1, d - 2, pur);
    let mut i = 0;
    while i < 4 {
        let px = if i & 1 == 0 { 0 } else { w - 1 };
        let pz = if i & 2 == 0 { 0 } else { d - 1 };
        let mut y = 0;
        while y < h {
            rc.put(pil, px, y, pz);
            y += 1;
        }
        i += 1;
    }
    if h >= 4 {
        let mx = w / 2;
        let mz = d / 2;
        if door_gap {
            rc.fill(mx, 1, 0, mx, 2, 0, 0);
            rc.fill(mx, 1, d - 1, mx, 2, d - 1, 0);
        } else if w >= 5 {
            rc.fill(mx, 1, 0, mx, 2, 0, glass);
            rc.fill(mx, 1, d - 1, mx, 2, d - 1, glass);
        }
        if d >= 5 {
            rc.fill(0, 1, mz, 0, 2, mz, glass);
            rc.fill(w - 1, 1, mz, w - 1, 2, mz, glass);
        }
    }
}

unsafe fn ec_roof_shape(rc: &mut RC, pur: i32, slab: i32, pil: i32, rod: i32) {
    let (w, h, d) = (rc.w, rc.h, rc.d);
    rc.fill(0, 0, 0, w - 1, 0, d - 1, pur);
    if h >= 3 && w >= 5 && d >= 5 {
        rc.fill(1, 1, 1, w - 2, 1, d - 2, pur);
        rc.fill(0, 2, 0, w - 1, 2, d - 1, slab);
        rc.fill(2, 2, 2, w - 3, h - 2, d - 3, pur);
    } else if h >= 2 {
        rc.fill(0, 1, 0, w - 1, 1, d - 1, slab);
    }
    let cx = w / 2;
    let cz = d / 2;
    let mut y = 2;
    while y < h - 1 {
        rc.put(pil, cx, y, cz);
        y += 1;
    }
    rc.put(rod, cx, h - 1, cz);
    rc.put(rod, 0, h - 1, 0);
    rc.put(rod, w - 1, h - 1, 0);
    rc.put(rod, 0, h - 1, d - 1);
    rc.put(rod, w - 1, h - 1, d - 1);
}

unsafe fn render_end_city(rc: &mut RC) {
    let kind = rc.p.kind;
    let pur = rc.sc(SC_PURPUR_BLOCK);
    let pil = rc.sc(SC_PURPUR_PILLAR);
    let esb = rc.sc(SC_END_STONE_BRICKS);
    let glass = rc.sc(SC_MAGENTA_STAINED_GLASS);
    let rod = rc.sc(SC_END_ROD);
    let slab = rc.sc(SC_PURPUR_SLAB);
    let (w, h, d) = (rc.w, rc.h, rc.d);
    match kind {
        EK_FLOOR => {
            ec_room(rc, esb, pur, pil, glass, true);
            rc.fill(1, 1, 1, w - 2, 1, d - 2, esb);
            let s = rc.stair(SF_PURPUR, S_DIR);
            rc.put(s, w / 2, 1, 0);
        }
        EK_TOWER_PIECE | EK_TOWER_BASE | EK_FAT_BASE | EK_FAT_MID => {
            ec_room(rc, esb, pur, pil, glass, true);
            if rc.p.kind == EK_TOWER_BASE {
                let mut y = 5;
                while y < h {
                    rc.fill(0, y, 0, w - 1, y, 0, pur);
                    rc.fill(0, y, d - 1, w - 1, y, d - 1, pur);
                    rc.fill(0, y, 1, 0, y, d - 2, pur);
                    rc.fill(w - 1, y, 1, w - 1, y, d - 2, pur);
                    y += 1;
                }
            }
            if rc.p.kind == EK_FAT_MID {
                let g = rc.sc(SC_MAGENTA_STAINED_GLASS);
                rc.fill(3, 1, 0, w - 4, 2, 0, g);
                rc.fill(3, 1, d - 1, w - 4, 2, d - 1, g);
            }
        }
        EK_ROOF => ec_roof_shape(rc, pur, slab, pil, rod),
        EK_TOWER_TOP | EK_FAT_TOP => ec_roof_shape(rc, pur, slab, pil, rod),
        EK_BRIDGE_PIECE => {
            rc.fill(0, 0, 0, w - 1, 0, d - 1, pur);
            rc.fill(0, 1, 0, 0, 1, d - 1, esb);
            rc.fill(w - 1, 1, 0, w - 1, 1, d - 1, esb);
            let mut z = 0;
            while z < d {
                if z % 2 == 0 {
                    rc.put(rod, 0, 2, z);
                    rc.put(rod, w - 1, 2, z);
                } else {
                    rc.put(slab, 0, 1, z);
                    rc.put(slab, w - 1, 1, z);
                }
                z += 1;
            }
        }
        EK_BRIDGE_END => {
            rc.fill(0, 0, 0, w - 1, 0, d - 1, pur);
            let mut i = 0;
            while i < 4 {
                let px = if i & 1 == 0 { 0 } else { w - 1 };
                let pz = if i & 2 == 0 { 0 } else { d - 1 };
                let mut y = 0;
                while y < h {
                    rc.put(pil, px, y, pz);
                    y += 1;
                }
                i += 1;
            }
            rc.fill(1, 2, 1, w - 2, 2, d - 2, pur);
            rc.put(rod, w / 2, 2, d / 2);
            rc.fill(1, 1, 0, w - 2, 1, 0, slab);
        }
        EK_BRIDGE_STEEP => {
            let mut z = 0;
            while z < d {
                let y = z;
                if y < h {
                    rc.fill(0, y, z, w - 1, y, z, pur);
                    rc.put(esb, 0, y + 1, z);
                    rc.put(esb, w - 1, y + 1, z);
                }
                z += 1;
            }
        }
        EK_BRIDGE_GENTLE => {
            let mut z = 0;
            while z < d {
                let y = z / 2;
                if y < h {
                    rc.fill(0, y, z, w - 1, y, z, pur);
                    rc.put(esb, 0, y + 1, z);
                    rc.put(esb, w - 1, y + 1, z);
                }
                z += 1;
            }
        }
        EK_SHIP => {
            // hull: end stone bricks with purpur deck, mast, brewing stand, chest
            rc.fill(0, 0, 0, w - 1, 0, d - 1, esb);
            rc.fill(0, 1, 0, w - 1, 1, 0, esb);
            rc.fill(0, 1, d - 1, w - 1, 1, d - 1, esb);
            rc.fill(0, 1, 1, 0, 1, d - 2, esb);
            rc.fill(w - 1, 1, 1, w - 1, 1, d - 2, esb);
            rc.fill(0, 2, 1, w - 1, 2, d - 2, esb);
            rc.fill(1, 3, 1, w - 2, 3, d - 2, pur);
            let gt = rc.sc(SC_MAGENTA_GLAZED_TERRACOTTA);
            let mut z = 2;
            while z < d - 2 {
                rc.put(gt, 0, 2, z);
                rc.put(gt, w - 1, 2, z);
                z += 3;
            }
            rc.fill(0, 4, 1, 0, 4, d - 2, slab);
            rc.fill(w - 1, 4, 1, w - 1, 4, d - 2, slab);
            // mast and sail
            rc.fill(w / 2, 4, 10, w / 2, 8, 10, pil);
            rc.fill(w / 2 - 3, 6, 10, w / 2 + 3, 8, 10, pur);
            rc.put(rod, w / 2, 9, 10);
            // deck contents
            rc.put(rc.sc(SC_BREWING_STAND), 2, 4, d - 6);
            rc.put(rc.sc(SC_LODESTONE), w - 3, 4, d - 6);
            rc.put(rc.sc(SC_CHEST), w / 2, 4, d - 4);
            rc.put(rod, w / 2, 5, d - 1);
            rc.put(rod, w / 2, 5, 0);
            let g = rc.sc(SC_WHITE_STAINED_GLASS);
            rc.fill(2, 2, d - 1, w - 3, 2, d - 1, g);
        }
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// Ancient city (piece layout designed from the vanilla 26.3 palette)
// ---------------------------------------------------------------------------
const AK_CENTER: i32 = 0;
const AK_ROAD: i32 = 1;
const AK_WALL: i32 = 2;
const AK_WALL_RUIN: i32 = 3;
const AK_TOWER: i32 = 4;
const AK_ICE_BOX: i32 = 5;
const AK_CAMP: i32 = 6;
const AK_CHAMBER: i32 = 7;
const AK_GATE: i32 = 8;

fn adv(dir: i32, n: i32) -> (i32, i32) {
    match dir & 3 {
        0 => (0, -n),
        1 => (n, 0),
        2 => (0, n),
        _ => (-n, 0),
    }
}

#[allow(clippy::too_many_arguments)]
fn place_centered(pieces: &mut Vec<Piece>, ty: i32, kind: i32, name: &str, rot: i32, depth: i32, cxw: i32, y: i32, czw: i32, w: i32, h: i32, d: i32) -> Piece {
    let (xs, zs) = if rot & 1 == 1 { (d, w) } else { (w, d) };
    let p = tpiece(ty, kind, name, rot, depth, cxw - xs / 2, y, czw - zs / 2, w, h, d);
    pieces.push(p);
    p
}

unsafe fn gen_ancient_city(ctx: i32, cx: i32, cz: i32) -> Result<Option<StartBuild>, i32> {
    if potential_chunk(24, 8, 20083232, false, cx, cz) != (cx, cz) {
        return Ok(None);
    }
    let Some(b) = get_biome_chunk(ctx, cx, cz, -7) else { return Err(2); };
    if !tag_has(TAG_ANCIENT_CITY, b) {
        return Ok(None);
    }
    let mut r = JR::new();
    r.set_large_feature_seed(S2_SEED, cx, cz);
    let x0 = cx * 16 + 8;
    let z0 = cz * 16 + 8;
    let fy = -51;
    let mut pieces: Vec<Piece> = Vec::new();
    place_centered(&mut pieces, TY_ANCIENT_CITY, AK_CENTER, "city_center", 0, 0, x0, fy, z0, 33, 27, 33);
    let mut dir = 0;
    while dir < 4 {
        let segs = 2 + r.next_int(2);
        let mut dist = 16;
        let mut k = 0;
        while k < segs {
            dist += 10;
            let (ax, az) = adv(dir, dist);
            place_centered(&mut pieces, TY_ANCIENT_CITY, AK_ROAD, "road", dir, 1, x0 + ax, fy, z0 + az, 9, 4, 21);
            let fl = r.next_int(3);
            let n = pieces.len() - 1;
            pieces[n].f0 = fl;
            dist += 10;
            k += 1;
        }
        let (ax, az) = adv(dir, dist + 12);
        let kind = r.next_int(6);
        match kind {
            0 => { place_centered(&mut pieces, TY_ANCIENT_CITY, AK_TOWER, "tower", dir, 1, x0 + ax, fy, z0 + az, 13, 18, 13); }
            1 => { place_centered(&mut pieces, TY_ANCIENT_CITY, AK_CHAMBER, "chamber", dir, 1, x0 + ax, fy, z0 + az, 15, 8, 15); }
            2 => { place_centered(&mut pieces, TY_ANCIENT_CITY, AK_ICE_BOX, "ice_box", dir, 1, x0 + ax, fy, z0 + az, 9, 7, 9); }
            3 => { place_centered(&mut pieces, TY_ANCIENT_CITY, AK_CAMP, "camp", dir, 1, x0 + ax, fy, z0 + az, 11, 5, 11); }
            4 => { place_centered(&mut pieces, TY_ANCIENT_CITY, AK_GATE, "gate", dir, 1, x0 + ax, fy, z0 + az, 15, 13, 7); }
            _ => { place_centered(&mut pieces, TY_ANCIENT_CITY, AK_WALL_RUIN, "wall_ruin", dir, 1, x0 + ax, fy, z0 + az, 13, 8, 11); }
        }
        let side = 1 + r.next_int(2);
        let (bx, bz) = adv(dir, dist);
        let (sx2, sz2) = adv(cw(dir), side * 14);
        place_centered(&mut pieces, TY_ANCIENT_CITY, AK_WALL_RUIN, "wall_ruin", dir, 1, x0 + bx + sx2, fy, z0 + bz + sz2, 13, 8, 11);
        dir += 1;
    }
    // corner wall stubs
    let mut i = 0;
    while i < 4 {
        let (sx2, sz2) = adv(i, 42);
        let (tx, tz) = adv(cw(i), 36);
        place_centered(&mut pieces, TY_ANCIENT_CITY, AK_WALL_RUIN, "wall_ruin", i, 1, x0 + sx2 + tx, fy, z0 + sz2 + tz, 13, 8, 11);
        i += 1;
    }
    let mut bb = pieces[0].bb;
    let mut i = 1;
    while i < pieces.len() {
        bb.encap(&pieces[i].bb);
        i += 1;
    }
    Ok(Some(StartBuild { ty: TY_ANCIENT_CITY, bb, pieces }))
}

unsafe fn render_ancient_city(rc: &mut RC) {
    let kind = rc.p.kind;
    let ds = rc.sc(SC_DEEPSLATE);
    let db = rc.sc(SC_DEEPSLATE_BRICKS);
    let cdb = rc.sc(SC_CRACKED_DEEPSLATE_BRICKS);
    let dt = rc.sc(SC_DEEPSLATE_TILES);
    let cdt = rc.sc(SC_CRACKED_DEEPSLATE_TILES);
    let cd = rc.sc(SC_COBBLED_DEEPSLATE);
    let rd = rc.sc(SC_REINFORCED_DEEPSLATE);
    let ch = rc.sc(SC_CHISELED_DEEPSLATE);
    let sculk = rc.sc(SC_SCULK);
    let vein = rc.sc(SC_SCULK_VEIN);
    let sensor = rc.sc(SC_SCULK_SENSOR);
    let catalyst = rc.sc(SC_SCULK_CATALYST);
    let shrieker = rc.sc(SC_SCULK_SHRIEKER);
    let wc = rc.sc(SC_WHITE_CANDLE);
    let bc = rc.sc(SC_BLACK_CANDLE);
    let chest = rc.sc(SC_CHEST);
    let (w, h, d) = (rc.w, rc.h, rc.d);
    match kind {
        AK_CENTER => {
            // floor
            rc.fill(0, 0, 0, w - 1, 1, d - 1, ds);
            rc.fill(2, 1, 2, w - 3, 1, d - 3, db);
            rc.fill(8, 1, 8, w - 9, 1, d - 9, dt);
            // walls
            rc.fill(0, 2, 0, w - 1, 12, 0, db);
            rc.fill(0, 2, d - 1, w - 1, 12, d - 1, db);
            rc.fill(0, 2, 1, 0, 12, d - 2, db);
            rc.fill(w - 1, 2, 1, w - 1, 12, d - 2, db);
            let mut i = 0;
            while i < 4 {
                let px = if i & 1 == 0 { 0 } else { w - 1 };
                let pz = if i & 2 == 0 { 0 } else { d - 1 };
                let mut y = 1;
                while y < h - 2 {
                    rc.put(ch, px, y, pz);
                    y += 1;
                }
                i += 1;
            }
            // tower upper ring
            rc.fill(0, 13, 0, w - 1, 13, 0, dt);
            rc.fill(0, 13, d - 1, w - 1, 13, d - 1, dt);
            rc.fill(0, 13, 1, 0, 13, d - 2, dt);
            rc.fill(w - 1, 13, 1, w - 1, 13, d - 2, dt);
            rc.fill(4, 14, 4, w - 5, 20, 4, cdb);
            rc.fill(4, 14, d - 5, w - 5, 20, d - 5, cdb);
            rc.fill(4, 14, 5, 4, 20, d - 6, cdb);
            rc.fill(w - 5, 14, 5, w - 5, 20, d - 6, cdb);
            rc.fill(6, 2, 6, w - 7, 2, d - 7, sculk);
            // portal frame
            let cx = w / 2;
            let cz = d / 2;
            rc.fill(cx - 3, 3, cz - 3, cx + 3, 3, cz + 3, db);
            rc.fill(cx - 3, 4, cz - 3, cx + 3, 4, cz - 3, rd);
            rc.fill(cx - 3, 4, cz + 3, cx + 3, 4, cz + 3, rd);
            rc.fill(cx - 3, 4, cz - 2, cx - 3, 8, cz + 2, rd);
            rc.fill(cx + 3, 4, cz - 2, cx + 3, 8, cz + 2, rd);
            rc.fill(cx - 2, 8, cz - 3, cx + 2, 8, cz - 3, rd);
            rc.fill(cx - 2, 8, cz + 3, cx + 2, 8, cz + 3, rd);
            rc.fill(cx - 2, 4, cz - 2, cx + 2, 7, cz + 2, sculk);
            rc.put(rd, cx, 5, cz);
            rc.fill(cx - 2, 9, cz, cx + 2, 9, cz, ch);
            // wool statue + lights
            rc.fill(cx - 2, 2, d - 8, cx + 2, 5, d - 8, rc.sc(SC_CYAN_WOOL));
            rc.fill(cx - 1, 6, d - 8, cx + 1, 7, d - 8, rc.sc(SC_LIGHT_BLUE_WOOL));
            rc.fill(cx - 1, 2, 8, cx + 1, 2, 8, rc.sc(SC_BLUE_WOOL));
            rc.put(chest, cx - 5, 2, 5);
            rc.put(shrieker, cx + 5, 2, d - 6);
            rc.put(shrieker, cx - 5, 2, d - 6);
            rc.put(catalyst, cx + 6, 2, 6);
            rc.put(sensor, cx - 6, 2, d - 5);
            rc.put(wc, cx - 2, 2, 8);
            rc.put(wc, cx + 2, 2, 8);
            rc.put(bc, cx, 2, 5);
            let mut x = 1;
            while x < w - 1 {
                rc.put(vein, x, 1, 1);
                rc.put(vein, x, 1, d - 2);
                x += 4;
            }
        }
        AK_ROAD => {
            let mut z = 0;
            while z < d {
                let mut x = 1;
                while x < w - 1 {
                    let f = rc.rng.next_float();
                    let st = if f < 0.4 { cd } else if f < 0.75 { ds } else if f < 0.92 { db } else { vein };
                    rc.put(st, x, 0, z);
                    x += 1;
                }
                if z % 7 == 3 {
                    rc.put(sensor, 1, 1, z);
                    rc.put(sensor, w - 2, 1, z);
                }
                z += 1;
            }
            rc.put(sensor, w / 2, 1, 1);
        }
        AK_WALL | AK_GATE => {
            let gp = if kind == AK_GATE { 1 } else { 0 };
            let mut z = 0;
            while z < d {
                let mut x = 0;
                while x < w {
                    let edge = x < 2 || x > w - 3;
                    if edge {
                        let mut y = 0;
                        while y < h {
                            let f = rc.rng.next_float();
                            let st = if y == h - 1 { ch } else if f < 0.2 { cdb } else { db };
                            rc.put(st, x, y, z);
                            y += 1;
                        }
                    } else if gp != 0 && z < 2 {
                        rc.fill(x, 0, z, x, 3, z, 0);
                    }
                    x += 1;
                }
                z += 1;
            }
            if gp != 0 {
                rc.fill(2, 4, 0, w - 3, 5, 1, ch);
                rc.put(rd, w / 2, 6, 0);
            }
            rc.put(vein, w / 2, 1, d / 2);
        }
        AK_WALL_RUIN => {
            let mut z = 1;
            while z < d - 1 {
                let mut x = 1;
                while x < w - 1 {
                    let f = rc.rng.next_float();
                    let hh = ((f * 5.0) as i32) + 1;
                    let mut y = 0;
                    while y < hh && y < h {
                        let st = if f < 0.25 { cdb } else { db };
                        rc.put(st, x, y, z);
                        y += 1;
                    }
                    if f < 0.08 {
                        rc.put(sculk, x, hh, z);
                    }
                    x += 1;
                }
                z += 1;
            }
            rc.fill(1, 0, 1, w - 2, 0, d - 2, ds);
        }
        AK_TOWER => {
            rc.fill(0, 0, 0, w - 1, 0, d - 1, ds);
            rc.fill(1, 0, 1, w - 2, 0, d - 2, dt);
            rc.fill(1, 7, 1, w - 2, 7, d - 2, db);
            rc.fill(1, 14, 1, w - 2, 14, d - 2, db);
            let mut y = 1;
            while y < h {
                rc.fill(0, y, 0, w - 1, y, 0, db);
                rc.fill(0, y, d - 1, w - 1, y, d - 1, db);
                rc.fill(0, y, 1, 0, y, d - 2, db);
                rc.fill(w - 1, y, 1, w - 1, y, d - 2, db);
                y += 1;
            }
            let mut i = 0;
            while i < 4 {
                let px = if i & 1 == 0 { 0 } else { w - 1 };
                let pz = if i & 2 == 0 { 0 } else { d - 1 };
                let mut y = 0;
                while y < h {
                    rc.put(if y == h - 1 { ch } else { dt }, px, y, pz);
                    y += 1;
                }
                i += 1;
            }
            let cx = w / 2;
            rc.put(catalyst, cx, 1, d / 2);
            rc.put(shrieker, cx, 8, d / 2);
            rc.put(chest, cx, 8, cx);
            rc.put(chest, cx - 1, 1, cx);
            rc.put(wc, cx, 1, 1);
            if h > 15 {
                rc.fill(2, h - 1, 2, w - 3, h - 1, 2, cdb);
                rc.fill(2, h - 1, d - 3, w - 3, h - 1, d - 3, cdb);
            }
        }
        AK_ICE_BOX => {
            rc.fill(0, 0, 0, w - 1, 0, d - 1, ds);
            rc.fill(1, 0, 1, w - 2, 0, d - 2, db);
            rc.fill(1, 1, 0, w - 2, 1, 0, db);
            rc.fill(1, 1, d - 1, w - 2, 1, d - 1, db);
            rc.fill(0, 1, 1, 0, 1, d - 2, db);
            rc.fill(w - 1, 1, 1, w - 1, 1, d - 2, db);
            let glass = rc.sc(SC_LIGHT_BLUE_WOOL);
            rc.fill(1, 2, 1, w - 2, 2, d - 2, glass);
            rc.fill(1, 3, 1, w - 2, 3, d - 2, rc.sc(SC_BLUE_WOOL));
            rc.put(rc.sc(SC_GRAY_WOOL), w / 2, 4, d / 2);
            rc.put(rd, w / 2, 5, d / 2);
            rc.put(chest, w / 2, 1, d - 3);
            rc.put(shrieker, w / 2, 1, 2);
            rc.put(wc, 1, 1, 1);
        }
        AK_CAMP => {
            rc.fill(0, 0, 0, w - 1, 0, d - 1, cd);
            let dirt = rc.sc(SC_COARSE_DIRT);
            rc.fill(2, 0, 2, w - 3, 0, d - 3, dirt);
            let log = rc.sc(SC_OAK_LOG);
            let mut i = 0;
            while i < 4 {
                let (dx, dz) = adv(i, 2);
                rc.put(log, w / 2 + dx, 1, d / 2 + dz);
                i += 1;
            }
            rc.put(rc.sc(SC_CAMPFIRE), w / 2, 1, d / 2);
            let wool = rc.sc(SC_GRAY_WOOL);
            let wool2 = rc.sc(SC_BLUE_WOOL);
            rc.fill(1, 1, 1, 2, 2, 2, wool);
            rc.fill(w - 3, 1, 1, w - 2, 2, 2, wool2);
            rc.fill(1, 1, d - 3, 2, 2, d - 2, wool2);
            rc.put(chest, w - 2, 1, d - 2);
            rc.put(sensor, 1, 1, d / 2);
        }
        _ => {
            // AK_CHAMBER
            rc.fill(0, 0, 0, w - 1, 0, d - 1, ds);
            rc.fill(2, 0, 2, w - 3, 0, d - 3, dt);
            let mut y = 1;
            while y < 5 {
                rc.fill(0, y, 0, w - 1, y, 0, db);
                rc.fill(0, y, d - 1, w - 1, y, d - 1, db);
                rc.fill(0, y, 1, 0, y, d - 2, db);
                rc.fill(w - 1, y, 1, w - 1, y, d - 2, db);
                y += 1;
            }
            rc.fill(0, 5, 0, w - 1, 5, d - 1, cdb);
            rc.fill(1, 6, 1, w - 2, 6, d - 2, db);
            rc.fill(2, 1, 2, 4, 1, 2, rc.sc(SC_BLUE_WOOL));
            rc.put(chest, w - 3, 1, 2);
            rc.put(shrieker, w / 2, 1, d - 3);
            rc.put(catalyst, 2, 1, d - 3);
            rc.put(wc, w - 3, 1, d - 3);
            rc.put(bc, 2, 1, 2);
            rc.fill(0, 1, 0, 0, 4, 0, ch);
            rc.fill(w - 1, 1, 0, w - 1, 4, 0, ch);
            rc.fill(0, 1, d - 1, 0, 4, d - 1, ch);
            rc.fill(w - 1, 1, d - 1, w - 1, 4, d - 1, ch);
        }
    }
}

// ---------------------------------------------------------------------------
// Trail ruins (piece layout designed from the vanilla 26.3 palette)
// ---------------------------------------------------------------------------
const TK_TOWER: i32 = 0;
const TK_ROAD: i32 = 1;
const TK_ROOM: i32 = 2;
const TK_DEBRIS: i32 = 3;

unsafe fn gen_trail_ruins(ctx: i32, cx: i32, cz: i32) -> Result<Option<StartBuild>, i32> {
    if potential_chunk(34, 8, 83469867, false, cx, cz) != (cx, cz) {
        return Ok(None);
    }
    let Some(hidx) = get_heights(ctx, cx, cz, 0) else { return Err(2); };
    let surf = height_of(hidx, 8, 8);
    let sx = cx * 16 + 8;
    let sz = cz * 16 + 8;
    let start_y = surf - 15;
    let Some(b) = get_biome_chunk(ctx, cx, cz, fldiv(start_y, 4)) else { return Err(2); };
    if !tag_has(TAG_TRAIL_RUINS, b) {
        return Ok(None);
    }
    let mut r = JR::new();
    r.set_large_feature_seed(S2_SEED, cx, cz);
    let rot = r.next_int(4);
    let variant = r.next_int(5);
    let mut pieces: Vec<Piece> = Vec::new();
    let mut tp = tpiece(TY_TRAIL_RUINS, TK_TOWER, "trail_room", rot, 0, sx - 5, start_y, sz - 5, 11, 15, 11);
    tp.f0 = variant;
    pieces.push(tp);
    let mut dist = 10;
    let segs = 2 + r.next_int(2);
    let mut k = 0;
    while k < segs {
        let (ax, az) = adv(rot, dist);
        place_centered(&mut pieces, TY_TRAIL_RUINS, TK_ROAD, "debris", rot, 1, sx + ax, start_y, sz + az, 7, 4, 17);
        let fl = r.next_int(3);
        let n = pieces.len() - 1;
            pieces[n].f0 = fl;
        dist += 15;
        k += 1;
    }
    let (ax, az) = adv(rot, dist + 6);
    place_centered(&mut pieces, TY_TRAIL_RUINS, TK_ROOM, "trail_room", rot, 1, sx + ax, start_y, sz + az, 9, 5, 9);
    let n = pieces.len() - 1;
    pieces[n].f0 = variant;
    let mut i = 0;
    while i < 4 {
        let a = i * 2;
        let dirs = [0, 1, 2, 3];
        let dd = dirs[i as usize];
        let side = if i % 2 == 0 { 1 } else { -1 };
        let (px, pz) = adv(cw(rot + 0), 0);
        let _ = (px, pz, a);
        let (bx, bz) = adv(dd, 11 + r.next_int(6) * side);
        place_centered(&mut pieces, TY_TRAIL_RUINS, TK_DEBRIS, "debris", rot, 1, sx + bx, start_y, sz + bz, 5, 3, 5);
        let fl = r.next_int(3);
        let n = pieces.len() - 1;
            pieces[n].f0 = fl;
        i += 1;
    }
    let mut bb = pieces[0].bb;
    let mut i = 1;
    while i < pieces.len() {
        bb.encap(&pieces[i].bb);
        i += 1;
    }
    Ok(Some(StartBuild { ty: TY_TRAIL_RUINS, bb, pieces }))
}

unsafe fn render_trail_ruins(rc: &mut RC) {
    let kind = rc.p.kind;
    let mud = rc.sc(SC_MUD);
    let mb = rc.sc(SC_MUD_BRICKS);
    let pm = rc.sc(SC_PACKED_MUD);
    let tc = rc.sc(SC_TERRACOTTA);
    let wt = rc.sc(SC_WHITE_TERRACOTTA);
    let gr = rc.sc(SC_GRAVEL);
    let dirt = rc.sc(SC_DIRT);
    let cd = rc.sc(SC_COARSE_DIRT);
    let rd = rc.sc(SC_ROOTED_DIRT);
    let sg = rc.sc(SC_SUSPICIOUS_GRAVEL);
    let ss = rc.sc(SC_SUSPICIOUS_SAND);
    let op = rc.sc(SC_OAK_PLANKS);
    let ol = rc.sc(SC_OAK_LOG);
    let torch = rc.sc(SC_TORCH);
    let chest = rc.sc(SC_CHEST);
    let (w, h, d) = (rc.w, rc.h, rc.d);
    match kind {
        TK_TOWER => {
            rc.fill(0, 0, 0, w - 1, 0, d - 1, mb);
            rc.fill(1, 0, 1, w - 2, 0, d - 2, gr);
            rc.fill(2, 0, 2, w - 3, 0, d - 3, pm);
            let mut y = 1;
            while y < h - 1 {
                let broken = rc.rng.next_float();
                let top = if broken < 0.25 { h - 4 } else if broken < 0.6 { h - 2 } else { h };
                if y < top {
                    let st = if y % 4 == 3 { tc } else if y == 2 { wt } else { mb };
                    rc.fill(0, y, 0, w - 1, y, 0, st);
                    rc.fill(0, y, d - 1, w - 1, y, d - 1, st);
                    rc.fill(0, y, 1, 0, y, d - 2, st);
                    rc.fill(w - 1, y, 1, w - 1, y, d - 2, st);
                }
                y += 1;
            }
            // inner room
            rc.fill(3, 2, 3, w - 4, 2, 3, mb);
            rc.fill(3, 2, d - 4, w - 4, 2, d - 4, mb);
            rc.fill(3, 2, 4, 3, 2, d - 5, mb);
            rc.fill(w - 4, 2, 4, w - 4, 2, d - 5, mb);
            rc.put(ol, 3, 1, 3);
            rc.put(ol, w - 4, 1, 3);
            rc.put(ol, 3, 1, d - 4);
            rc.put(ol, w - 4, 1, d - 4);
            rc.put(sg, w / 2, 1, 2);
            rc.put(sg, w / 2 + 1, 1, 2);
            rc.put(sg, 2, 1, d / 2);
            rc.put(sg, w - 3, 1, d / 2);
            rc.put(ss, w / 2, 1, d / 2);
            rc.put(chest, w / 2, 1, d - 3);
            rc.put(torch, w / 2 - 2, 3, 2);
            rc.put(torch, w / 2 + 2, 3, 2);
            rc.fill(1, h - 1, 1, w - 2, h - 1, 2, op);
            rc.put(ol, 1, h - 1, 1);
            rc.put(ol, w - 2, h - 1, 1);
        }
        TK_ROAD => {
            let mut z = 0;
            while z < d {
                let mut x = 0;
                while x < w {
                    let f = rc.rng.next_float();
                    if x == 0 || x == w - 1 {
                        if f < 0.45 {
                            rc.put(if f < 0.15 { mb } else { dirt }, x, 1, z);
                        }
                    } else {
                        let st = if f < 0.25 { mud } else if f < 0.45 { mb } else if f < 0.65 { gr } else if f < 0.8 { tc } else if f < 0.9 { cd } else if f < 0.95 { rd } else { sg };
                        rc.put(st, x, 0, z);
                    }
                    x += 1;
                }
                if z % 6 == 2 {
                    rc.put(ol, 0, 1, z);
                    rc.put(ol, w - 1, 1, z);
                }
                z += 1;
            }
        }
        TK_ROOM => {
            rc.fill(0, 0, 0, w - 1, 0, d - 1, mb);
            rc.fill(2, 0, 2, w - 3, 0, d - 3, op);
            let mut y = 1;
            while y < 4 {
                rc.fill(0, y, 0, w - 1, y, 0, if y == 2 { wt } else { mb });
                rc.fill(0, y, d - 1, w - 1, y, d - 1, if y == 2 { wt } else { mb });
                rc.fill(0, y, 1, 0, y, d - 2, mb);
                rc.fill(w - 1, y, 1, w - 1, y, d - 2, mb);
                y += 1;
            }
            rc.fill(2, 4, 2, w - 3, 4, d - 3, pm);
            rc.fill(1, 4, 1, w - 2, 4, 1, tc);
            rc.put(chest, w - 3, 1, 2);
            rc.put(sg, 2, 1, d - 3);
            rc.put(sg, 3, 1, d - 3);
            rc.put(ss, w - 3, 1, d - 3);
            rc.put(torch, 2, 2, 2);
            rc.put(rc.sc(SC_WHITE_CANDLE), w - 3, 1, d - 4);
        }
        _ => {
            let mut z = 0;
            while z < d {
                let mut x = 0;
                while x < w {
                    let f = rc.rng.next_float();
                    let st = if f < 0.25 { mud } else if f < 0.45 { tc } else if f < 0.65 { gr } else if f < 0.8 { dirt } else if f < 0.9 { mb } else { sg };
                    rc.put(st, x, 0, z);
                    if f > 0.86 && z > 0 && z < d - 1 {
                        rc.put(st, x, 1, z);
                    }
                    x += 1;
                }
                z += 1;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Bastion remnant (four start variants; geometry designed from the palette)
// ---------------------------------------------------------------------------
const BK_BASE: i32 = 0;
const BK_BRIDGE: i32 = 1;
const BK_RAMPART: i32 = 2;
const BK_HOUSING: i32 = 3;
const BK_STABLE: i32 = 4;
const BK_TREASURE: i32 = 5;

unsafe fn gen_bastion(ctx: i32, cx: i32, cz: i32) -> Result<Option<StartBuild>, i32> {
    if potential_chunk(27, 4, 30084232, false, cx, cz) != (cx, cz) {
        return Ok(None);
    }
    let mut r0 = JR::new();
    r0.set_large_feature_seed(S2_SEED, cx, cz);
    let pick = r0.next_int(5);
    if pick < 2 {
        let Some(b) = get_biome_chunk(ctx, cx, cz, 8) else { return Err(2); };
        if !tag_has(TAG_FORTRESS, b) {
            return Ok(None);
        }
        return Ok(Some(gen_fortress(cx, cz)));
    }
    let Some(b) = get_biome_chunk(ctx, cx, cz, 8) else { return Err(2); };
    if !tag_has(TAG_BASTION, b) {
        return Ok(None);
    }
    let mut r = JR::new();
    r.set_large_feature_seed(S2_SEED, cx, cz);
    let variant = r.next_int(4);
    let rot = r.next_int(4);
    let sx = cx * 16 + 8;
    let sz = cz * 16 + 8;
    let y = 33;
    let mut pieces: Vec<Piece> = Vec::new();
    match variant {
        0 => {
            place_centered(&mut pieces, TY_BASTION, BK_BASE, "base", rot, 0, sx, y, sz, 25, 20, 25);
            let (ax, az) = adv(rot, 9);
            place_centered(&mut pieces, TY_BASTION, BK_HOUSING, "housing", rot, 1, sx + ax, y + 4, sz + az, 9, 9, 11);
            let (ax, az) = adv(cw(rot), 9);
            place_centered(&mut pieces, TY_BASTION, BK_HOUSING, "housing", rot, 1, sx + ax, y + 2, sz + az, 9, 9, 11);
            let (ax, az) = adv(cw(cw(rot)), 12);
            place_centered(&mut pieces, TY_BASTION, BK_RAMPART, "rampart", rot, 1, sx + ax, y, sz + az, 5, 12, 21);
        }
        1 => {
            place_centered(&mut pieces, TY_BASTION, BK_BASE, "base", rot, 0, sx, y, sz, 21, 12, 21);
            let (ax, az) = adv(rot, 7);
            place_centered(&mut pieces, TY_BASTION, BK_STABLE, "stable", rot, 1, sx + ax, y + 2, sz + az, 11, 8, 15);
            let (ax, az) = adv(cw(rot), 10);
            place_centered(&mut pieces, TY_BASTION, BK_RAMPART, "rampart", rot, 1, sx + ax, y, sz + az, 5, 10, 17);
        }
        2 => {
            place_centered(&mut pieces, TY_BASTION, BK_BASE, "base", rot, 0, sx, y, sz, 17, 12, 17);
            place_centered(&mut pieces, TY_BASTION, BK_TREASURE, "treasure", rot, 1, sx, y + 2, sz, 11, 10, 11);
            let (ax, az) = adv(rot, 8);
            place_centered(&mut pieces, TY_BASTION, BK_RAMPART, "rampart", rot, 1, sx + ax, y, sz + az, 5, 8, 13);
        }
        _ => {
            place_centered(&mut pieces, TY_BASTION, BK_BASE, "base", rot, 0, sx, y, sz, 9, 9, 17);
            let (ax, az) = adv(rot, 16);
            place_centered(&mut pieces, TY_BASTION, BK_BRIDGE, "bridge", rot, 1, sx + ax, y, sz + az, 7, 7, 33);
            let (ax, az) = adv(rot, 38);
            place_centered(&mut pieces, TY_BASTION, BK_RAMPART, "rampart", rot, 1, sx + ax, y, sz + az, 5, 11, 13);
            let (ax2, az2) = adv(cw(rot), 9);
            place_centered(&mut pieces, TY_BASTION, BK_HOUSING, "housing", rot, 1, sx + ax2, y + 1, sz + az2, 9, 8, 9);
        }
    }
    let mut bb = pieces[0].bb;
    let mut i = 1;
    while i < pieces.len() {
        bb.encap(&pieces[i].bb);
        i += 1;
    }
    Ok(Some(StartBuild { ty: TY_BASTION, bb, pieces }))
}

unsafe fn render_bastion(rc: &mut RC) {
    let kind = rc.p.kind;
    let bs = rc.sc(SC_BLACKSTONE);
    let pb = rc.sc(SC_POLISHED_BLACKSTONE);
    let pbb = rc.sc(SC_POLISHED_BLACKSTONE_BRICKS);
    let ch = rc.sc(SC_CHISELED_POLISHED_BLACKSTONE);
    let cr = rc.sc(SC_CRACKED_POLISHED_BLACKSTONE_BRICKS);
    let gb = rc.sc(SC_GILDED_BLACKSTONE);
    let gold = rc.sc(SC_GOLD_BLOCK);
    let bas = rc.sc(SC_BASALT);
    let pbas = rc.sc(SC_POLISHED_BASALT);
    let sbas = rc.sc(SC_SMOOTH_BASALT);
    let bsl = rc.sc(SC_BLACKSTONE_SLAB);
    let psl = rc.sc(SC_POLISHED_BLACKSTONE_BRICK_SLAB);
    let chain = rc.sc(SC_IRON_CHAIN);
    let shroom = rc.sc(SC_SHROOMLIGHT);
    let lava = rc.sc(SC_LAVA);
    let chest = rc.sc(SC_CHEST);
    let plate = rc.sc(SC_POLISHED_BLACKSTONE_PRESSURE_PLATE);
    let (w, h, d) = (rc.w, rc.h, rc.d);
    let bw = |f: f64| -> i32 { if f < 0.18 { cr } else if f < 0.42 { bs } else { pbb } };
    match kind {
        BK_BASE => {
            rc.fill(0, 0, 0, w - 1, 0, d - 1, bs);
            rc.fill(2, 0, 2, w - 3, 0, d - 3, pbb);
            let mut z = 1;
            while z < d - 1 {
                let mut y = 1;
                while y < h - 4 {
                    let st = bw(rc.rng.next_float());
                    rc.fill(0, y, z, 0, y, z, st);
                    rc.fill(w - 1, y, z, w - 1, y, z, st);
                    y += 1;
                }
                rc.put(ch, 0, h - 1, z);
                let mut z2 = 1;
                while z2 < d - 1 {
                    z2 += 5;
                }
                z += 3;
            }
            let mut x = 1;
            while x < w - 1 {
                let mut y = 1;
                while y < h - 4 {
                    let st = bw(rc.rng.next_float());
                    rc.fill(x, y, 0, x, y, 0, st);
                    rc.fill(x, y, d - 1, x, y, d - 1, st);
                    y += 1;
                }
                x += 3;
            }
            // battlements + corners
            let mut x = 0;
            while x < w {
                if x % 2 == 0 {
                    rc.put(pbb, x, h - 4, 0);
                    rc.put(pbb, x, h - 4, d - 1);
                }
                x += 1;
            }
            let mut z = 0;
            while z < d {
                if z % 2 == 0 {
                    rc.put(pbb, 0, h - 4, z);
                    rc.put(pbb, w - 1, h - 4, z);
                }
                z += 1;
            }
            let mut i = 0;
            while i < 4 {
                let px = if i & 1 == 0 { 0 } else { w - 1 };
                let pz = if i & 2 == 0 { 0 } else { d - 1 };
                let mut y = 0;
                while y < h - 2 {
                    rc.put(if y % 4 == 3 { ch } else { pb }, px, y, pz);
                    y += 1;
                }
                rc.put(shroom, px, h - 1, pz);
                rc.put(lava, px, 0, if pz == 0 { pz + 1 } else { pz - 1 });
                i += 1;
            }
            // interior lava pit and gold
            rc.fill(w / 2 - 1, 1, d / 2 - 1, w / 2 + 1, 1, d / 2 + 1, lava);
            rc.put(gold, w / 2 - 3, 1, d / 2);
            rc.put(gb, w / 2 + 3, 1, d / 2);
            rc.put(chest, w / 2, 1, 2);
            rc.put(plate, x0_room(w), 1, d / 2);
        }
        BK_BRIDGE => {
            let mut z = 0;
            while z < d {
                rc.fill(0, 0, z, w - 1, 0, z, if z % 4 == 0 { pb } else { pbb });
                rc.put(bs, 0, 1, z);
                rc.put(bs, w - 1, 1, z);
                if z % 3 == 0 {
                    rc.put(psl, 0, 2, z);
                    rc.put(psl, w - 1, 2, z);
                }
                if z % 6 == 3 {
                    rc.put(ch, 0, 2, z);
                    rc.put(ch, w - 1, 2, z);
                    rc.put(chain, 1, 3, z);
                    rc.put(chain, w - 2, 3, z);
                    rc.put(shroom, 1, 4, z);
                    rc.put(shroom, w - 2, 4, z);
                }
                z += 1;
            }
            rc.put(lava, w / 2, 1, 1);
            rc.put(bsl, w / 2, 1, d - 2);
        }
        BK_RAMPART => {
            let mut z = 0;
            while z < d {
                let mut x = 0;
                while x < w {
                    let mut y = 0;
                    while y < h {
                        let st = if y == h - 1 { ch } else if x == 0 || x == w - 1 { pb } else { bw(rc.rng.next_float()) };
                        rc.put(st, x, y, z);
                        y += 1;
                    }
                    x += 1;
                }
                if z % 2 == 0 {
                    rc.put(pbb, 1, h, z);
                    rc.put(pbb, w - 2, h, z);
                }
                if z % 5 == 2 {
                    rc.put(shroom, w / 2, h - 2, z);
                }
                z += 1;
            }
        }
        BK_HOUSING => {
            rc.fill(0, 0, 0, w - 1, 0, d - 1, bs);
            rc.fill(1, 0, 1, w - 2, 0, d - 2, pbb);
            let mut y = 1;
            while y < h - 1 {
                let f0 = rc.rng.next_float();
                let f1 = rc.rng.next_float();
                let f2 = rc.rng.next_float();
                let f3 = rc.rng.next_float();
                rc.fill(0, y, 0, w - 1, y, 0, bw(f0));
                rc.fill(0, y, d - 1, w - 1, y, d - 1, bw(f1));
                rc.fill(0, y, 1, 0, y, d - 2, bw(f2));
                rc.fill(w - 1, y, 1, w - 1, y, d - 2, bw(f3));
                y += 1;
            }
            rc.fill(1, h - 1, 1, w - 2, h - 1, d - 2, sbas);
            rc.fill(0, h - 1, 0, w - 1, h - 1, 0, psl);
            rc.fill(0, h - 1, d - 1, w - 1, h - 1, d - 1, psl);
            rc.put(shroom, 1, h - 2, 1);
            rc.put(shroom, w - 2, h - 2, d - 2);
            rc.put(chest, w / 2, 1, 2);
            rc.put(plate, w / 2, 1, d / 2);
            rc.fill(1, 1, 1, 2, 2, 2, gb);
            rc.put(gold, w / 2, 2, d / 2);
        }
        BK_STABLE => {
            rc.fill(0, 0, 0, w - 1, 0, d - 1, bs);
            rc.fill(1, 0, 1, w - 2, 0, d - 2, rc.sc(SC_COARSE_DIRT));
            let mut z = 1;
            while z < d - 1 {
                let mut x = 0;
                while x < w {
                    let mut y = 1;
                    while y < h - 1 {
                        let st = if (x + z) % 5 == 0 { bas } else if x == 0 || x == w - 1 { pbb } else { bs };
                        rc.put(st, x, y, z);
                        y += 1;
                    }
                    x += 1;
                }
                z += 1;
            }
            rc.fill(0, 1, 0, w - 1, 1, 0, pbb);
            rc.fill(0, 1, d - 1, w - 1, 1, d - 1, pbb);
            rc.fill(0, 1, 1, 0, 1, d - 2, pbb);
            rc.fill(w - 1, 1, 1, w - 1, 1, d - 2, pbb);
            rc.fill(1, h - 1, 1, w - 2, h - 1, d - 2, psl);
            rc.fill(w / 2 - 1, 1, d / 2 - 1, w / 2 + 1, 1, d / 2 + 1, lava);
            rc.put(chest, 2, 1, d - 3);
            rc.put(shroom, w - 2, h - 2, 2);
            rc.put(pbas, w / 2, 2, 1);
        }
        _ => {
            // BK_TREASURE
            rc.fill(0, 0, 0, w - 1, 0, d - 1, bs);
            rc.fill(1, 0, 1, w - 2, 0, d - 2, pbb);
            let mut y = 1;
            while y < h - 1 {
                rc.fill(0, y, 0, w - 1, y, 0, if y % 3 == 0 { gb } else { pbb });
                rc.fill(0, y, d - 1, w - 1, y, d - 1, if y % 3 == 0 { gb } else { pbb });
                rc.fill(0, y, 1, 0, y, d - 2, if y % 3 == 1 { gb } else { pbb });
                rc.fill(w - 1, y, 1, w - 1, y, d - 2, if y % 3 == 1 { gb } else { pbb });
                y += 1;
            }
            rc.fill(1, h - 1, 1, w - 2, h - 1, d - 2, pb);
            rc.fill(w / 2 - 2, 1, d / 2 - 2, w / 2 + 2, 1, d / 2 + 2, gold);
            rc.fill(w / 2 - 1, 2, d / 2 - 1, w / 2 + 1, 2, d / 2 + 1, gold);
            rc.put(gold, w / 2, 3, d / 2);
            rc.put(chest, 1, 1, 1);
            rc.put(chest, w - 2, 1, 1);
            rc.put(chest, 1, 1, d - 2);
            rc.put(chest, w - 2, 1, d - 2);
            rc.put(shroom, w / 2, h - 2, 1);
            rc.put(lava, 1, 1, d / 2);
            rc.put(lava, w - 2, 1, d / 2);
        }
    }
}

fn x0_room(w: i32) -> i32 {
    if w > 6 { 2 } else { 1 }
}

// ---------------------------------------------------------------------------
// Nether fossil (single template piece; 14 shapes approximated by bone blocks)
// ---------------------------------------------------------------------------
const FK_FOSSIL: i32 = 0;

unsafe fn gen_fossil(ctx: i32, cx: i32, cz: i32) -> Result<Option<StartBuild>, i32> {
    if potential_chunk(2, 1, 14357921, false, cx, cz) != (cx, cz) {
        return Ok(None);
    }
    let mut r = JR::new();
    r.set_large_feature_seed(S2_SEED, cx, cz);
    let x = cx * 16 + r.next_int(16);
    let z = cz * 16 + r.next_int(16);
    let y0 = 32 + r.next_int(223);
    let Some(hidx) = get_heights(ctx, x >> 4, z >> 4, 1) else { return Err(2); };
    let floor_y = height_of(hidx, x & 15, z & 15);
    let y = if y0 > floor_y { floor_y + 1 } else { y0 };
    if y <= 32 {
        return Ok(None);
    }
    let Some(biome) = get_biome_point(ctx, x >> 2, y >> 2, z >> 2) else { return Err(2); };
    if !tag_has(TAG_FOSSIL, biome) {
        return Ok(None);
    }
    let rot = r.next_int(4);
    let variant = r.next_int(14);
    let mut p = tpiece(TY_FOSSIL, FK_FOSSIL, "fossil", rot, 0, x, y, z, 12, 6, 12);
    p.f0 = variant;
    let bb = p.bb;
    Ok(Some(StartBuild { ty: TY_FOSSIL, bb, pieces: vec![p] }))
}

unsafe fn render_fossil(rc: &mut RC) {
    let variant = rc.p.f0;
    let bone = rc.sc(SC_BONE_BLOCK);
    let quartz = rc.sc(SC_QUARTZ_BLOCK);
    let coal = rc.sc(SC_COAL_ORE);
    let qore = rc.sc(SC_NETHER_QUARTZ_ORE);
    let (w, h, d) = (rc.w, rc.h, rc.d);
    let cx = w / 2;
    let cz = d / 2;
    let ribs = 3 + variant % 4;
    let long = w.min(d);
    // spine along the longer local axis (z when d >= w)
    let along_z = d >= w;
    let mut i = 1;
    while i < long - 2 {
        let (x, z) = if along_z { (cx, i) } else { (i, cz) };
        rc.put(bone, x, 1, z);
        rc.put(bone, x, 2, z);
        i += 2;
    }
    // skull at one end
    let (sx, sz) = if along_z { (cx, 1) } else { (1, cz) };
    rc.fill(sx - 1, 1, sz - 1, sx + 1, 3, sz + 1, bone);
    rc.put(coal, sx - 1, 2, sz);
    rc.put(coal, sx + 1, 2, sz);
    if along_z {
        rc.put(coal, sx, 2, sz + 1);
    } else {
        rc.put(coal, sx + 1, 2, sz);
    }
    // ribs arching over the spine
    let mut k = 0;
    while k < ribs {
        let base = 3 + k * 2 + (variant % 2);
        if along_z {
            if base < d - 2 {
                let span = 1 + (variant + k) % 3;
                let mut y = 2;
                while y < h - 1 && y < 3 + span {
                    rc.put(bone, cx - span, y, base);
                    rc.put(bone, cx + span, y, base);
                    y += 1;
                }
                rc.put(bone, cx - span + 1, y, base);
                rc.put(bone, cx + span - 1, y, base);
            }
        } else if base < w - 2 {
            let span = 1 + (variant + k) % 3;
            let mut y = 2;
            while y < h - 1 && y < 3 + span {
                rc.put(bone, base, y, cz - span);
                rc.put(bone, base, y, cz + span);
                y += 1;
            }
            rc.put(bone, base, y, cz - span + 1);
            rc.put(bone, base, y, cz + span - 1);
        }
        k += 1;
    }
    // tail and loose ore
    if along_z {
        rc.put(bone, cx, 1, d - 2);
        rc.put(bone, cx + 1, 1, d - 2);
    } else {
        rc.put(bone, w - 2, 1, cz);
        rc.put(bone, w - 2, 1, cz + 1);
    }
    rc.put(if variant % 2 == 0 { qore } else { quartz }, cx - 2, 1, cz + 2);
    rc.put(coal, cx + 2, 1, cz - 2);
    rc.put(qore, cx + 1, 1, cz + 3);
}

// ---------------------------------------------------------------------------
// start records, placement dispatch, chunk rendering and exports
// ---------------------------------------------------------------------------
unsafe fn push_start(ctx: i32, cx: i32, cz: i32, sb: StartBuild) {
    let c = ctx as usize;
    if S2_START_COUNT[c] as usize >= MAX_STARTS {
        return;
    }
    let poff = S2_PIECE_COUNT[c];
    let mut pcnt = 0i32;
    for p in sb.pieces.iter() {
        if S2_PIECE_COUNT[c] as usize >= MAX_PIECES {
            break;
        }
        let b = c * MAX_PIECES + S2_PIECE_COUNT[c] as usize;
        S2_PIECES[b][PC_KIND] = p.kind;
        S2_PIECES[b][PC_NAME] = p.name;
        S2_PIECES[b][PC_TY] = p.ty;
        S2_PIECES[b][PC_FRAME] = p.frame;
        S2_PIECES[b][PC_ROT] = p.rot;
        S2_PIECES[b][PC_DEPTH] = p.depth;
        S2_PIECES[b][PC_BB] = p.bb.x0;
        S2_PIECES[b][PC_BB + 1] = p.bb.y0;
        S2_PIECES[b][PC_BB + 2] = p.bb.z0;
        S2_PIECES[b][PC_BB + 3] = p.bb.x1;
        S2_PIECES[b][PC_BB + 4] = p.bb.y1;
        S2_PIECES[b][PC_BB + 5] = p.bb.z1;
        S2_PIECES[b][PC_F0] = p.f0;
        S2_PIECES[b][PC_F1] = p.f1;
        S2_PIECES[b][PC_F2] = p.f2;
        S2_PIECES[b][PC_BLOCKS] = 0;
        S2_PIECE_COUNT[c] += 1;
        pcnt += 1;
    }
    let s = c * MAX_STARTS + S2_START_COUNT[c] as usize;
    S2_STARTS[s][SR_TY] = sb.ty;
    S2_STARTS[s][SR_CX] = cx;
    S2_STARTS[s][SR_CZ] = cz;
    S2_STARTS[s][SR_BB] = sb.bb.x0;
    S2_STARTS[s][SR_BB + 1] = sb.bb.y0;
    S2_STARTS[s][SR_BB + 2] = sb.bb.z0;
    S2_STARTS[s][SR_BB + 3] = sb.bb.x1;
    S2_STARTS[s][SR_BB + 4] = sb.bb.y1;
    S2_STARTS[s][SR_BB + 5] = sb.bb.z1;
    S2_STARTS[s][SR_POFF] = poff;
    S2_STARTS[s][SR_PCNT] = pcnt;
    S2_START_COUNT[c] += 1;
}

unsafe fn load_piece(idx: usize) -> Piece {
    let r = &S2_PIECES[idx];
    Piece {
        kind: r[PC_KIND],
        name: r[PC_NAME],
        ty: r[PC_TY],
        frame: r[PC_FRAME],
        rot: r[PC_ROT],
        depth: r[PC_DEPTH],
        bb: BBox::new(r[PC_BB], r[PC_BB + 1], r[PC_BB + 2], r[PC_BB + 3], r[PC_BB + 4], r[PC_BB + 5]),
        f0: r[PC_F0],
        f1: r[PC_F1],
        f2: r[PC_F2],
        blocks: 0,
    }
}

unsafe fn render_piece(rc: &mut RC) {
    if S2_TEMPLATE_MODE {
        match rc.p.ty {
            TY_ANCIENT_CITY | TY_MANSION | TY_TRAIL_RUINS | TY_BASTION | TY_FOSSIL | TY_END_CITY => return,
            _ => {}
        }
    }
    match rc.p.ty {
        TY_STRONGHOLD => render_stronghold(rc),
        TY_ANCIENT_CITY => render_ancient_city(rc),
        TY_MANSION => render_mansion(rc),
        TY_TRAIL_RUINS => render_trail_ruins(rc),
        TY_FORTRESS => render_fortress(rc),
        TY_BASTION => render_bastion(rc),
        TY_FOSSIL => render_fossil(rc),
        TY_END_CITY => render_end_city(rc),
        _ => {}
    }
}

// ensure the starts for chunk (cx, cz) are in the cache. Err(2) = host data requested.
unsafe fn ensure_chunk_starts(ctx: i32, cx: i32, cz: i32) -> Result<(), i32> {
    if !S2_READY {
        return Err(-1);
    }
    if ctx < 0 || ctx as usize >= S2_MAX_CTX {
        return Err(-1);
    }
    if ch_find(ctx, cx, cz) >= 0 {
        return Ok(());
    }
    let c = ctx as usize;
    if S2_START_COUNT[c] as usize + 96 > MAX_STARTS || S2_PIECE_COUNT[c] as usize + 384 > MAX_PIECES {
        return Err(-3);
    }
    let pstart = S2_START_COUNT[c];
    let ppiece = S2_PIECE_COUNT[c];
    let mut res: Result<(), i32> = Ok(());
    if S2_DIM == 0 {
        let mut sh_done = false;
        let mut i = 0usize;
        while i < NRING {
            match ring_result(ctx, i) {
                Ok((lx, lz)) => {
                    if lx == cx && lz == cz && !sh_done {
                        sh_done = true;
                        match gen_stronghold(ctx, cx, cz) {
                            Ok(Some(sb)) => push_start(ctx, cx, cz, sb),
                            Ok(None) => {}
                            Err(e) => res = Err(e),
                        }
                    }
                }
                Err(e) => {
                    res = Err(e);
                    break;
                }
            }
            i += 1;
        }
        if res.is_ok() {
            let gens: [unsafe fn(i32, i32, i32) -> Result<Option<StartBuild>, i32>; 3] =
                [gen_ancient_city, gen_trail_ruins, gen_mansion];
            let mut g = 0;
            while g < 3 && res.is_ok() {
                match gens[g](ctx, cx, cz) {
                    Ok(Some(sb)) => push_start(ctx, cx, cz, sb),
                    Ok(None) => {}
                    Err(e) => res = Err(e),
                }
                g += 1;
            }
        }
    } else if S2_DIM == 1 {
        match gen_bastion(ctx, cx, cz) {
            Ok(Some(sb)) => push_start(ctx, cx, cz, sb),
            Ok(None) => {}
            Err(e) => res = Err(e),
        }
        if res.is_ok() {
            match gen_fossil(ctx, cx, cz) {
                Ok(Some(sb)) => push_start(ctx, cx, cz, sb),
                Ok(None) => {}
                Err(e) => res = Err(e),
            }
        }
    } else if S2_DIM == 2 {
        match gen_end_city(ctx, cx, cz) {
            Ok(Some(sb)) => push_start(ctx, cx, cz, sb),
            Ok(None) => {}
            Err(e) => res = Err(e),
        }
    }
    match res {
        Ok(()) => {
            ch_insert(ctx, cx, cz, pstart, S2_START_COUNT[c] - pstart);
            Ok(())
        }
        Err(e) => {
            S2_START_COUNT[c] = pstart;
            S2_PIECE_COUNT[c] = ppiece;
            Err(e)
        }
    }
}

#[no_mangle]
pub extern "C" fn structures2_set_template_mode(mode: i32) {
    unsafe {
        S2_TEMPLATE_MODE = mode != 0;
    }
}

#[no_mangle]
pub extern "C" fn structures2_chunk(ctx: i32, cx: i32, cz: i32) -> i32 {
    unsafe {
        if !S2_READY {
            return -1;
        }
        if ctx < 0 || ctx as usize >= S2_MAX_CTX {
            return -1;
        }
        let c0 = ctx as usize;
        if S2_START_COUNT[c0] as usize + 256 > MAX_STARTS
            || S2_PIECE_COUNT[c0] as usize + 1024 > MAX_PIECES
        {
            reset_ctx(ctx);
        }
        if let Err(e) = ensure_chunk_starts(ctx, cx, cz) {
            return e;
        }
        let mut dz = -RING_REACH;
        while dz <= RING_REACH {
            let mut dx = -RING_REACH;
            while dx <= RING_REACH {
                if let Err(e) = ensure_chunk_starts(ctx, cx + dx, cz + dz) {
                    return e;
                }
                dx += 1;
            }
            dz += 1;
        }
        let c = ctx as usize;
        let ob = c * OUT_SIZE;
        let mut i = 0;
        while i < OUT_SIZE {
            S2_OUT[ob + i] = 0;
            i += 1;
        }
        let clip = BBox::new(cx * 16, S2_MIN_Y, cz * 16, cx * 16 + 15, S2_MIN_Y + S2_HEIGHT - 1, cz * 16 + 15);
        let mut nz = -RING_REACH;
        while nz <= RING_REACH {
            let mut nx = -RING_REACH;
            while nx <= RING_REACH {
                let ci = ch_find(ctx, cx + nx, cz + nz);
                if ci >= 0 {
                    let first = S2_CH_FIRST[ci as usize];
                    let cnt = S2_CH_CNT[ci as usize];
                    let mut si = 0;
                    while si < cnt {
                        let s = c * MAX_STARTS + (first + si) as usize;
                        let poff = S2_STARTS[s][SR_POFF];
                        let pcnt = S2_STARTS[s][SR_PCNT];
                        let mut pi = 0;
                        while pi < pcnt {
                            let idx = c * MAX_PIECES + (poff + pi) as usize;
                            let p = load_piece(idx);
                            if p.bb.intersects(&clip) {
                                let mut rc = RC::new(ctx, p, clip, false);
                                render_piece(&mut rc);
                            }
                            pi += 1;
                        }
                        si += 1;
                    }
                }
                nx += 1;
            }
            nz += 1;
        }
        0
    }
}

/// Stronghold ring start chunk positions for this seed (dim 0 only).
/// Writes (lx, lz) i32 pairs to `out` (max NRING = 128 pairs) and returns
/// the count written. Returns -2 when a biome square request is pending
/// (host fills it, calls structures2_provide(), then calls again), -1 when
/// not ready / wrong dimension / bad arguments.
#[no_mangle]
pub extern "C" fn structures2_ring_positions(ctx: i32, out: i32) -> i32 {
    unsafe {
        if !S2_READY || S2_DIM != 0 || ctx < 0 || (ctx as usize) >= S2_MAX_CTX || out <= 0 {
            return -1;
        }
        let mut count = 0i32;
        let mut i = 0usize;
        while i < NRING {
            match ring_result(ctx, i) {
                Ok((lx, lz)) => {
                    let p = (out as usize) + (count as usize) * 8;
                    *(p as *mut i32) = lx;
                    *((p + 4) as *mut i32) = lz;
                    count += 1;
                }
                Err(2) => return -2,
                Err(_) => return -1,
            }
            i += 1;
        }
        count
    }
}

#[no_mangle]
pub extern "C" fn structures2_start_count(ctx: i32, cx: i32, cz: i32) -> i32 {
    unsafe {
        if ctx >= 0 && (ctx as usize) < S2_MAX_CTX {
            let c = ctx as usize;
            if S2_START_COUNT[c] as usize + 96 > MAX_STARTS
                || S2_PIECE_COUNT[c] as usize + 384 > MAX_PIECES
            {
                reset_ctx(ctx);
            }
        }
        if let Err(e) = ensure_chunk_starts(ctx, cx, cz) {
            return e;
        }
        let ci = ch_find(ctx, cx, cz);
        if ci < 0 {
            return 0;
        }
        S2_CH_CNT[ci as usize]
    }
}

#[no_mangle]
pub extern "C" fn structures2_start_fields(ctx: i32, cx: i32, cz: i32, sidx: i32) -> i32 {
    unsafe {
        if ctx >= 0 && (ctx as usize) < S2_MAX_CTX {
            let c = ctx as usize;
            if S2_START_COUNT[c] as usize + 96 > MAX_STARTS
                || S2_PIECE_COUNT[c] as usize + 384 > MAX_PIECES
            {
                reset_ctx(ctx);
            }
        }
        if let Err(e) = ensure_chunk_starts(ctx, cx, cz) {
            return e;
        }
        let ci = ch_find(ctx, cx, cz);
        if ci < 0 {
            return -1;
        }
        if sidx < 0 || sidx >= S2_CH_CNT[ci as usize] {
            return -1;
        }
        let s = ctx as usize * MAX_STARTS + (S2_CH_FIRST[ci as usize] + sidx) as usize;
        let mut i = 0;
        while i < 12 {
            S2_SER[i] = 0;
            i += 1;
        }
        S2_SER[0] = S2_STARTS[s][SR_TY];
        S2_SER[1] = S2_STARTS[s][SR_CX];
        S2_SER[2] = S2_STARTS[s][SR_CZ];
        let mut i = 0;
        while i < 6 {
            S2_SER[3 + i] = S2_STARTS[s][SR_BB + i];
            i += 1;
        }
        S2_SER[9] = S2_STARTS[s][SR_POFF];
        S2_SER[10] = S2_STARTS[s][SR_PCNT];
        0
    }
}

#[no_mangle]
pub extern "C" fn structures2_piece_fields(ctx: i32, cx: i32, cz: i32, sidx: i32, pidx: i32) -> i32 {
    unsafe {
        if ctx >= 0 && (ctx as usize) < S2_MAX_CTX {
            let c = ctx as usize;
            if S2_START_COUNT[c] as usize + 96 > MAX_STARTS
                || S2_PIECE_COUNT[c] as usize + 384 > MAX_PIECES
            {
                reset_ctx(ctx);
            }
        }
        if let Err(e) = ensure_chunk_starts(ctx, cx, cz) {
            return e;
        }
        let ci = ch_find(ctx, cx, cz);
        if ci < 0 || sidx < 0 || sidx >= S2_CH_CNT[ci as usize] {
            return -1;
        }
        let s = ctx as usize * MAX_STARTS + (S2_CH_FIRST[ci as usize] + sidx) as usize;
        let poff = S2_STARTS[s][SR_POFF];
        let pcnt = S2_STARTS[s][SR_PCNT];
        if pidx < 0 || pidx >= pcnt {
            return -1;
        }
        let b = ctx as usize * MAX_PIECES + (poff + pidx) as usize;
        let mut i = 0;
        while i < 16 {
            S2_SER[i] = S2_PIECES[b][i];
            i += 1;
        }
        1
    }
}

#[no_mangle]
pub extern "C" fn structures2_count_start(ctx: i32, cx: i32, cz: i32, sidx: i32) -> i32 {
    unsafe {
        if ctx >= 0 && (ctx as usize) < S2_MAX_CTX {
            let c = ctx as usize;
            if S2_START_COUNT[c] as usize + 96 > MAX_STARTS
                || S2_PIECE_COUNT[c] as usize + 384 > MAX_PIECES
            {
                reset_ctx(ctx);
            }
        }
        if let Err(e) = ensure_chunk_starts(ctx, cx, cz) {
            return e;
        }
        let ci = ch_find(ctx, cx, cz);
        if ci < 0 || sidx < 0 || sidx >= S2_CH_CNT[ci as usize] {
            return -1;
        }
        let c = ctx as usize;
        let s = c * MAX_STARTS + (S2_CH_FIRST[ci as usize] + sidx) as usize;
        let poff = S2_STARTS[s][SR_POFF];
        let pcnt = S2_STARTS[s][SR_PCNT];
        let mut total = 0i32;
        let mut pi = 0;
        while pi < pcnt {
            let b = c * MAX_PIECES + (poff + pi) as usize;
            let p = load_piece(b);
            let clip = p.bb;
            let mut rc = RC::new(ctx, p, clip, true);
            render_piece(&mut rc);
            S2_PIECES[b][PC_BLOCKS] = rc.count;
            total += rc.count;
            pi += 1;
        }
        total
    }
}

#[no_mangle]
pub extern "C" fn structures2_ser_ptr() -> i32 {
    unsafe { S2_SER.as_ptr() as i32 }
}

#[no_mangle]
pub extern "C" fn structures2_out_ptr(ctx: i32) -> i32 {
    unsafe {
        if ctx < 0 || ctx as usize >= S2_MAX_CTX {
            return -1;
        }
        (S2_OUT.as_ptr() as usize + ctx as usize * OUT_SIZE * 2) as i32
    }
}

#[no_mangle]
pub extern "C" fn structures2_block_count(ctx: i32) -> i32 {
    unsafe {
        if ctx < 0 || ctx as usize >= S2_MAX_CTX {
            return -1;
        }
        let ob = ctx as usize * OUT_SIZE;
        let ca = S2_SCALAR[SC_CAVE_AIR];
        let mut n = 0;
        let mut i = 0;
        while i < OUT_SIZE {
            let v = S2_OUT[ob + i] as i32;
            if v != 0 && v != ca {
                n += 1;
            }
            i += 1;
        }
        n
    }
}

#[no_mangle]
pub extern "C" fn structures2_type_name(i: i32) -> i32 {
    let names = [
        "minecraft:stronghold",
        "minecraft:ancient_city",
        "minecraft:mansion",
        "minecraft:trail_ruins",
        "minecraft:fortress",
        "minecraft:bastion_remnant",
        "minecraft:nether_fossil",
        "minecraft:end_city",
    ];
    if i < 0 || i as usize >= names.len() {
        return -1;
    }
    unsafe { find_str_local(names[i as usize]) }
}

#[no_mangle]
pub extern "C" fn structures2_str_ptr(i: i32) -> i32 {
    unsafe {
        if i < 0 || i >= S2_N_STR {
            return -1;
        }
        (S2_TBL_PTR + S2_STR_OFF[i as usize]) as i32
    }
}

#[no_mangle]
pub extern "C" fn structures2_str_len(i: i32) -> i32 {
    unsafe {
        if i < 0 || i >= S2_N_STR {
            return -1;
        }
        S2_STR_LEN[i as usize] as i32
    }
}

#[no_mangle]
pub extern "C" fn structures2_static_end() -> i32 {
    unsafe {
        let mut e = S2_OUT.as_ptr() as usize + S2_MAX_CTX * OUT_SIZE * 2;
        let p = S2_PIECES.as_ptr() as usize + S2_MAX_CTX * MAX_PIECES * PC_LEN * 4;
        if p > e { e = p; }
        let p = S2_STARTS.as_ptr() as usize + S2_MAX_CTX * MAX_STARTS * SR_LEN * 4;
        if p > e { e = p; }
        let p = S2_H_VAL.as_ptr() as usize + S2_MAX_CTX * H_N * 256 * 4;
        if p > e { e = p; }
        let p = S2_RSQ_DATA.as_ptr() as usize + S2_MAX_CTX * RSQ_N * RSQ_LEN * 4;
        if p > e { e = p; }
        let p = S2_IN_BUF.as_ptr() as usize + RSQ_LEN * 4;
        if p > e { e = p; }
        e as i32
    }
}

