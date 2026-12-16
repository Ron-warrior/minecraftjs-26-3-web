// convert.rs — 26.3 block-state conversion in Rust.
//
// Two conversion modes share the same compiled table:
//
// 1. Legacy 1.8 conversion (`convert26_chunk`), kept for the live gameplay
//    path and old saves:
//   * each 26.3 flattened block-state id (0..35722) maps through the state
//     table to a 1.8 engine cell (block id << 4 | metadata),
//   * the 384-block column is written into 24 sections of 4096 u16 cells,
//     clipped to the engine window y -64..319,
//   * the 256 surface biome columns map from 26.3 biome ids to 1.8 biome ids
//     at the sea-level 4x4x4 cell.
//
// 2. Native 26.3 conversion (`convert26_native_chunk`):
//   * raw global block-state ids (0..35722) are copied through unchanged, so
//     deepslate, ores, copper, amethyst, tuff, calcite, dripstone, moss,
//     azalea, sculk, sculk vein, brick/tile variants and every property state
//     (stairs, slabs, logs, leaves, waterlogged) keep their exact id,
//   * the table's air bit table (version 2) decides which cells are air
//     (air, cave_air, void_air), so a section is present iff it holds at least
//     one non-air state; the same table maps the surface biomes,
//   * output layout is identical: 24 sections x 4096 u16, section s at
//     world y -64 + s*16, cell ((y+64)&15)<<8 | lz<<4 | lx.
//
// The JS path (convertPath 'js', ?convert=js) stays as the ground truth and
// the fallback.
//
// The table binary (app/data/mc263-convert.bin) is compiled by
// tools/build-convert-tables.mjs from the same block and biome registries the
// JS path uses.
//
// Exports:
//   convert26_version() -> i32
//   convert26_setup(ptr, len, min_y, height, y_offset) -> rc (0 ok)
//   convert26_chunk(blocks, biomes, out_sections, out_biomes) -> section mask
//       (negative rc on error; bit s is set when section s is non-null in JS)
//   convert26_native_setup(ptr, len, min_y, height, y_offset) -> rc (0 ok)
//   convert26_native_chunk(blocks, biomes, out_sections, out_biomes) -> mask
// Inputs and outputs are caller-supplied linear-memory buffers. Nothing here
// allocates; the bridge reuses its fixed scratch area at 28 MiB.
#![allow(static_mut_refs)]

const MAX_STATES: usize = 65536;
const MAX_BIOMES: usize = 256;
const OUT_SECTIONS: usize = 24;
const SECTION_CELLS: usize = 4096;
const ENGINE_MIN_Y: i32 = -64;
const ENGINE_MAX_Y: i32 = 319;
const SEA_LEVEL: i32 = 63;
const MAX_HEIGHT: i32 = 384;

static mut READY: bool = false;
static mut STATE_TBL: usize = 0;
static mut STATE_N: usize = 0;
static mut AIR_TBL: usize = 0;
static mut HAS_AIR: bool = false;
static mut BIOME_TBL: usize = 0;
static mut BIOME_N: usize = 0;
static mut BIOME_ROW: i32 = 0;
static mut BIOME_RAW_LEN: i32 = 0;
static mut MIN_Y: i32 = -64;
static mut HEIGHT: i32 = 384;
static mut Y_OFFSET: i32 = 0;
static mut Y_START: i32 = 0;
static mut Y_MAX: i32 = 0;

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
unsafe fn ld_u8(p: usize) -> u8 {
    *(p as *const u8)
}
#[inline(always)]
unsafe fn st_u8(p: usize, v: u8) {
    *(p as *mut u8) = v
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
#[inline(always)]
fn imin(a: i32, b: i32) -> i32 {
    if a < b { a } else { b }
}
#[inline(always)]
fn imax(a: i32, b: i32) -> i32 {
    if a > b { a } else { b }
}

#[no_mangle]
pub extern "C" fn convert26_version() -> i32 {
    1
}

/// Parse the conversion table file and store the table pointers.
/// Returns 0 on success, negative on a bad file.
#[no_mangle]
pub extern "C" fn convert26_setup(
    tbl_ptr: i32,
    tbl_len: i32,
    min_y: i32,
    height: i32,
    y_offset: i32,
) -> i32 {
    unsafe {
        let p = as_ptr(tbl_ptr);
        let len = tbl_len as usize;
        if len < 16 {
            return -1;
        }
        if ld_u8(p) != b'C'
            || ld_u8(p + 1) != b'2'
            || ld_u8(p + 2) != b'6'
            || ld_u8(p + 3) != b'3'
        {
            return -2;
        }
        let ver = ld_u32(p + 4);
        if ver != 1 && ver != 2 {
            return -3;
        }
        let nstates = ld_u32(p + 8) as usize;
        if nstates == 0 || nstates > MAX_STATES {
            return -4;
        }
        let st = p + 12;
        let bcount_at = st + nstates * 2;
        if bcount_at + 4 > p + len {
            return -5;
        }
        let nbio = ld_u32(bcount_at) as usize;
        if nbio == 0 || nbio > MAX_BIOMES {
            return -6;
        }
        let bt = bcount_at + 4;
        if bt + nbio > p + len {
            return -7;
        }
        // Version 2 appends the per-state air byte table used by native
        // conversion. Version 1 files stay readable for legacy conversion.
        let air = bt + nbio;
        if ver == 2 && air + nstates > p + len {
            return -7;
        }
        if height <= 0 || height > MAX_HEIGHT || height % 16 != 0 {
            return -8;
        }
        READY = false;
        STATE_TBL = st;
        STATE_N = nstates;
        BIOME_TBL = bt;
        BIOME_N = nbio;
        HAS_AIR = ver == 2;
        AIR_TBL = if ver == 2 { air } else { 0 };
        MIN_Y = min_y;
        HEIGHT = height;
        Y_OFFSET = y_offset;
        let sy = fldiv(SEA_LEVEL - min_y, 16);
        let qy = (SEA_LEVEL - min_y - sy * 16) >> 2;
        BIOME_ROW = (sy * 4 + qy) * 16;
        BIOME_RAW_LEN = (height >> 4) * 64;
        Y_START = imax(ENGINE_MIN_Y, min_y + y_offset);
        Y_MAX = imin(ENGINE_MAX_Y, min_y + height - 1 + y_offset);
        READY = true;
        0
    }
}

#[inline(always)]
unsafe fn is_air_state(cell: u16) -> bool {
    if HAS_AIR {
        if (cell as usize) < STATE_N {
            return ld_u8(AIR_TBL + cell as usize) != 0;
        }
        return true;
    }
    cell == 0
}

/// Parse the conversion table for native conversion (same validation as the
/// legacy setup, but kept separate so both modes can be configured in any
/// order). Returns 0 on success, negative on a bad file.
#[no_mangle]
pub extern "C" fn convert26_native_setup(
    tbl_ptr: i32,
    tbl_len: i32,
    min_y: i32,
    height: i32,
    y_offset: i32,
) -> i32 {
    let rc = convert26_setup(tbl_ptr, tbl_len, min_y, height, y_offset);
    if rc != 0 {
        return rc;
    }
    unsafe {
        if !HAS_AIR {
            return -9;
        }
    }
    0
}

/// Native 26.3 conversion: copy raw global state ids (0..35722) into the
/// 24-section column unchanged, skipping air states when choosing which
/// sections exist. Input and output layouts match `convert26_chunk`.
#[no_mangle]
pub extern "C" fn convert26_native_chunk(
    blocks_ptr: i32,
    biomes_ptr: i32,
    out_sections_ptr: i32,
    out_biomes_ptr: i32,
) -> i32 {
    unsafe {
        if !READY {
            return -1;
        }
        let blocks = as_ptr(blocks_ptr);
        let biomes = as_ptr(biomes_ptr);
        let outs = as_ptr(out_sections_ptr);
        let outb = as_ptr(out_biomes_ptr);
        let out_cells = OUT_SECTIONS * SECTION_CELLS;
        let mut i = 0usize;
        while i < out_cells {
            st_u16(outs + i * 2, 0);
            i += 1;
        }
        let total = 16 * (HEIGHT as usize) * 16;
        // Pass 1: decide which sections exist (any non-air state). Air states
        // do not create a section, but inside an existing section every raw
        // state id (including cave_air/void_air) is copied through exactly.
        let mut mask: u32 = 0;
        let mut i = 0usize;
        while i < total {
            let cell = ld_u16(blocks + i * 2);
            if cell != 0 && !is_air_state(cell) {
                let y = MIN_Y + ((i >> 8) as i32) + Y_OFFSET;
                if y >= Y_START && y <= Y_MAX {
                    mask |= 1u32 << ((y + 64) >> 4);
                }
            }
            i += 1;
        }
        // Pass 2: copy every cell of every present section unchanged.
        let mut i = 0usize;
        while i < total {
            let y = MIN_Y + ((i >> 8) as i32) + Y_OFFSET;
            if y >= Y_START && y <= Y_MAX {
                let yp = y + 64;
                let sec = (yp >> 4) as usize;
                if mask & (1u32 << sec) != 0 {
                    let lx = i & 15;
                    let lz = (i >> 4) & 15;
                    let off = ((yp & 15) as usize) << 8;
                    let idx = sec * SECTION_CELLS + off + (lz << 4) + lx;
                    st_u16(outs + idx * 2, ld_u16(blocks + i * 2));
                }
            }
            i += 1;
        }
        let mut lz = 0usize;
        while lz < 16 {
            let mut lx = 0usize;
            while lx < 16 {
                let idx = BIOME_ROW + (((lz >> 2) << 2) as i32) + ((lx >> 2) as i32);
                let bid = if idx >= 0 && idx < BIOME_RAW_LEN {
                    ld_u8(biomes + idx as usize)
                } else {
                    0
                };
                let out = if (bid as usize) < BIOME_N {
                    ld_u8(BIOME_TBL + bid as usize)
                } else {
                    1
                };
                st_u8(outb + lz * 16 + lx, out);
                lx += 1;
            }
            lz += 1;
        }
        mask as i32
    }
}

/// Convert one raw 26.3 chunk. `blocks` is u16[16*height*16] (state ids),
/// `biomes` is u8[(height>>4)*64] (4x4x4 biome ids), `out_sections` is
/// u16[24*4096] (zeroed here; only sections in the returned mask are used by
/// the bridge) and `out_biomes` is u8[256]. Returns the non-negative section
/// mask, or a negative rc on error.
#[no_mangle]
pub extern "C" fn convert26_chunk(
    blocks_ptr: i32,
    biomes_ptr: i32,
    out_sections_ptr: i32,
    out_biomes_ptr: i32,
) -> i32 {
    unsafe {
        if !READY {
            return -1;
        }
        let blocks = as_ptr(blocks_ptr);
        let biomes = as_ptr(biomes_ptr);
        let outs = as_ptr(out_sections_ptr);
        let outb = as_ptr(out_biomes_ptr);
        let out_cells = OUT_SECTIONS * SECTION_CELLS;
        let mut i = 0usize;
        while i < out_cells {
            st_u16(outs + i * 2, 0);
            i += 1;
        }
        let total = 16 * (HEIGHT as usize) * 16;
        let mut mask: u32 = 0;
        let mut i = 0usize;
        while i < total {
            let cell = ld_u16(blocks + i * 2);
            if cell != 0 {
                let y = MIN_Y + ((i >> 8) as i32) + Y_OFFSET;
                if y >= Y_START && y <= Y_MAX {
                    let lx = i & 15;
                    let lz = (i >> 4) & 15;
                    let yp = y + 64;
                    let sec = (yp >> 4) as usize;
                    let off = ((yp & 15) as usize) << 8;
                    let val = if (cell as usize) < STATE_N {
                        ld_u16(STATE_TBL + (cell as usize) * 2)
                    } else {
                        0
                    };
                    let idx = sec * SECTION_CELLS + off + (lz << 4) + lx;
                    st_u16(outs + idx * 2, val);
                    mask |= 1u32 << sec;
                }
            }
            i += 1;
        }
        let mut lz = 0usize;
        while lz < 16 {
            let mut lx = 0usize;
            while lx < 16 {
                let idx = BIOME_ROW + (((lz >> 2) << 2) as i32) + ((lx >> 2) as i32);
                let bid = if idx >= 0 && idx < BIOME_RAW_LEN {
                    ld_u8(biomes + idx as usize)
                } else {
                    0
                };
                let out = if (bid as usize) < BIOME_N {
                    ld_u8(BIOME_TBL + bid as usize)
                } else {
                    1
                };
                st_u8(outb + lz * 16 + lx, out);
                lx += 1;
            }
            lz += 1;
        }
        mask as i32
    }
}
