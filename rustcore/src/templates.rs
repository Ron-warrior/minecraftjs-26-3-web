// templates.rs — 26.3 structure template block painter (Rust).
//
// Paints the precompiled template paint pack
// (app/assets/minecraft/structure-templates-paint.bin, built by
// tools/build-template-paint263.mjs) into a caller-visible result buffer.
// The pack is copied by the JS bridge into the free tail of the 56 MiB
// initial linear memory (above the entity bridge, below the 512 KiB result
// buffer at 56 MiB - 512 KiB), so nothing here allocates or grows memory.
//
// Semantics match template263.js placeTemplate with no processors:
//   * template air IS emitted, absent cells are skipped,
//   * structure blocks are skipped at build time,
//   * jigsaw blocks become their final_state (structure_void = absent),
//     or keep their raw state when keepJigsaws != 0,
//   * positions use the vanilla min-corner transform (mirror first, then
//     clockwise rotation), states use the precomputed orientation table,
//   * clip is [minX,minY,minZ,maxX,maxY,maxZ] in world coordinates; any
//     min > max disables clipping.
//
// Exports:
//   tpl263_version() -> i32
//   tpl263_load(ptr, len) -> i32 (1 ok, 0 bad pack)
//   tpl263_ready() -> i32
//   tpl263_template_count() -> i32
//   tpl263_state_count() -> i32
//   tpl263_find(idPtr, idLen) -> i32 (template index or -1)
//   tpl263_paint(idx, rotation, mirror, ox, oy, oz,
//                minX, minY, minZ, maxX, maxY, maxZ, keepJigsaws) -> i32
//   tpl263_paint_at(recordOffset, ...same 12 args) -> i32
//   tpl263_result_ptr() -> i32
//   tpl263_result_len() -> i32
//   tpl263_last_count() -> i32
//   tpl263_fallback() -> i32 (1 when the last paint call fell back)
//   tpl263_fallback_count() -> i32
//   tpl263_clear_stats()
//
// Result buffer: u32 count, then count x [x i32, y i32, z i32, state u32].
#![allow(static_mut_refs)]

const MAGIC: &[u8; 8] = b"MCT263R1";
const MEM_TOP: usize = 56 * 1024 * 1024;
const RESULT_CAP: usize = 512 * 1024;
const RESULT_PTR: usize = MEM_TOP - RESULT_CAP;
const MAX_ENTRIES: usize = (RESULT_CAP - 4) / 16;

static mut READY: bool = false;
static mut BASE: usize = 0;
static mut LEN: usize = 0;
static mut STATES: u32 = 0;
static mut ROW_OFF: usize = 0;
static mut ORIENT_OFF: usize = 0;
static mut ROW_COUNT: u32 = 0;
static mut INDEX_OFF: usize = 0;
static mut INDEX_COUNT: u32 = 0;
static mut DATA_OFF: usize = 0;
static mut LAST_FALLBACK: i32 = 0;
static mut FALLBACK_COUNT: i32 = 0;
static mut LAST_COUNT: i32 = 0;

#[inline(always)]
unsafe fn ld_u8(p: usize) -> u8 { *(p as *const u8) }
#[inline(always)]
unsafe fn ld_u16(p: usize) -> u16 { core::ptr::read_unaligned(p as *const u16) }
#[inline(always)]
unsafe fn ld_u32(p: usize) -> u32 { core::ptr::read_unaligned(p as *const u32) }
#[inline(always)]
unsafe fn st_u32(p: usize, v: u32) { core::ptr::write_unaligned(p as *mut u32, v) }

#[inline(always)]
fn in_pack(off: usize, len: usize) -> bool {
    unsafe { off <= LEN && len <= LEN - off }
}

fn fallback() -> i32 {
    unsafe {
        LAST_FALLBACK = 1;
        FALLBACK_COUNT = FALLBACK_COUNT.wrapping_add(1);
        LAST_COUNT = 0;
    }
    -1
}

#[no_mangle]
pub extern "C" fn tpl263_version() -> i32 { 1 }

#[no_mangle]
pub extern "C" fn tpl263_ready() -> i32 { unsafe { if READY { 1 } else { 0 } } }

#[no_mangle]
pub extern "C" fn tpl263_template_count() -> i32 { unsafe { INDEX_COUNT as i32 } }

#[no_mangle]
pub extern "C" fn tpl263_state_count() -> i32 { unsafe { STATES as i32 } }

#[no_mangle]
pub extern "C" fn tpl263_result_ptr() -> i32 { RESULT_PTR as i32 }

#[no_mangle]
pub extern "C" fn tpl263_result_len() -> i32 { unsafe { LAST_COUNT * 16 + 4 } }

#[no_mangle]
pub extern "C" fn tpl263_last_count() -> i32 { unsafe { LAST_COUNT } }

#[no_mangle]
pub extern "C" fn tpl263_fallback() -> i32 { unsafe { LAST_FALLBACK } }

#[no_mangle]
pub extern "C" fn tpl263_fallback_count() -> i32 { unsafe { FALLBACK_COUNT } }

#[no_mangle]
pub extern "C" fn tpl263_clear_stats() {
    unsafe { LAST_FALLBACK = 0; FALLBACK_COUNT = 0; LAST_COUNT = 0; }
}

/// Validate the pack at ptr..ptr+len and keep it as the active pack.
#[no_mangle]
pub extern "C" fn tpl263_load(ptr: i32, len: i32) -> i32 {
    unsafe {
        READY = false;
        if ptr <= 0 || len < 64 { return 0; }
        let base = ptr as u32 as usize;
        let plen = len as u32 as usize;
        if base.checked_add(plen).map_or(true, |e| e > MEM_TOP) { return 0; }
        for i in 0..8 {
            if ld_u8(base + i) != MAGIC[i] { return 0; }
        }
        let hlen = ld_u32(base + 8) as usize;
        if hlen < 2 || hlen % 4 != 0 { return 0; }
        let rt = match base.checked_add(12).and_then(|v| v.checked_add(hlen)) { Some(v) => v, None => return 0 };
        if rt.checked_add(28).map_or(true, |e| e > base + plen) { return 0; }
        let states = ld_u32(rt);
        let row_off = ld_u32(rt + 4) as usize;
        let orient_off = ld_u32(rt + 8) as usize;
        let row_count = ld_u32(rt + 12);
        let index_off = ld_u32(rt + 16) as usize;
        let index_count = ld_u32(rt + 20);
        let data_off = ld_u32(rt + 24) as usize;
        if states == 0 || states > 65536 || row_count > 65536 || index_count > 65536 { return 0; }
        if row_off.checked_add(states as usize * 2).map_or(true, |e| e > plen) { return 0; }
        if orient_off.checked_add(row_count as usize * 24).map_or(true, |e| e > plen) { return 0; }
        if index_off.checked_add(4 + index_count as usize * 8).map_or(true, |e| e > plen) { return 0; }
        if data_off > plen { return 0; }
        BASE = base; LEN = plen; STATES = states;
        ROW_OFF = row_off; ORIENT_OFF = orient_off; ROW_COUNT = row_count;
        INDEX_OFF = index_off; INDEX_COUNT = index_count; DATA_OFF = data_off;
        LAST_FALLBACK = 0; FALLBACK_COUNT = 0; LAST_COUNT = 0;
        READY = true;
        1
    }
}

/// Find a template by id bytes; returns its index (0..count-1) or -1.
#[no_mangle]
pub extern "C" fn tpl263_find(id_ptr: i32, id_len: i32) -> i32 {
    unsafe {
        if !READY || id_ptr <= 0 || id_len < 0 { return -1; }
        let want = id_ptr as u32 as usize;
        let wlen = id_len as u32 as usize;
        if want == 0 || want.checked_add(wlen).map_or(true, |e| e > 512 * 1024 * 1024) { return -1; }
        let count = INDEX_COUNT as usize;
        let entries = INDEX_OFF + 4;
        let ids_base = entries + count * 8;
        if !in_pack(ids_base, 0) { return -1; }
        let mut id_off = ids_base;
        for i in 0..count {
            let n = ld_u16(BASE + entries + i * 8 + 4) as usize;
            if id_off.checked_add(n).map_or(true, |e| e > LEN) { return -1; }
            if n == wlen {
                let mut same = true;
                for k in 0..n {
                    if ld_u8(BASE + id_off + k) != ld_u8(want + k) { same = false; break; }
                }
                if same { return i as i32; }
            }
            id_off += n;
        }
        -1
    }
}

#[inline(always)]
unsafe fn orient_state(state: u32, rot: usize, mirror: usize) -> u32 {
    if state < STATES {
        let row = ld_u16(BASE + ROW_OFF + state as usize * 2) as u32;
        if row < ROW_COUNT {
            let idx = row as usize * 12 + rot * 3 + mirror;
            return ld_u16(BASE + ORIENT_OFF + idx * 2) as u32;
        }
    }
    state
}

#[inline(always)]
fn norm_rot(rotation: i32) -> usize {
    (((rotation % 4) + 4) % 4) as usize
}

#[inline(always)]
fn norm_mirror(mirror: i32) -> usize {
    match mirror { 1 => 1, 2 => 2, _ => 0 }
}

unsafe fn paint_record(
    rec: usize, rotation: i32, mirror: i32,
    ox: i32, oy: i32, oz: i32,
    cminx: i32, cminy: i32, cminz: i32, cmaxx: i32, cmaxy: i32, cmaxz: i32,
    keep_jigsaws: i32,
) -> i32 {
    if !READY || rec < DATA_OFF || !in_pack(rec, 16) { return fallback(); }
    let sx = ld_u16(BASE + rec) as usize;
    let sy = ld_u16(BASE + rec + 2) as usize;
    let sz = ld_u16(BASE + rec + 4) as usize;
    let pal_count = ld_u16(BASE + rec + 6) as usize;
    let run_count = ld_u32(BASE + rec + 8) as usize;
    let jig_count = ld_u32(BASE + rec + 12) as usize;
    let pal_ptr = rec + 16;
    let runs_ptr = match pal_ptr.checked_add(pal_count * 2) { Some(v) => v, None => return fallback() };
    let jig_ptr = match runs_ptr.checked_add(run_count * 3) { Some(v) => v, None => return fallback() };
    let end = match jig_ptr.checked_add(jig_count * 8) { Some(v) => v, None => return fallback() };
    if !in_pack(pal_ptr, end - pal_ptr) { return fallback(); }
    let vol = match sx.checked_mul(sy).and_then(|v| v.checked_mul(sz)) { Some(v) => v, None => return fallback() };
    let rot = norm_rot(rotation);
    let mir = norm_mirror(mirror);
    let clip_on = cminx <= cmaxx && cminy <= cmaxy && cminz <= cmaxz;
    let keep = keep_jigsaws != 0;
    st_u32(RESULT_PTR, 0);
    let mut out_count: usize = 0;
    let mut cell: usize = 0;
    let mut jig_i: usize = 0;
    let mut rp = runs_ptr;
    for _ in 0..run_count {
        let run_len = ld_u16(BASE + rp) as usize;
        let val = ld_u8(BASE + rp + 2) as usize;
        rp += 3;
        if val > pal_count { return fallback(); }
        let state = if val > 0 { ld_u16(BASE + pal_ptr + (val - 1) * 2) as u32 } else { 0 };
        for _ in 0..run_len {
            if cell >= vol { return fallback(); }
            let mut emit_state: u32 = 0;
            let mut emit = false;
            if keep {
                while jig_i < jig_count && (ld_u32(BASE + jig_ptr + jig_i * 8) as usize) < cell { jig_i += 1; }
                if jig_i < jig_count && (ld_u32(BASE + jig_ptr + jig_i * 8) as usize) == cell {
                    emit_state = ld_u16(BASE + jig_ptr + jig_i * 8 + 4) as u32;
                    emit = true;
                    jig_i += 1;
                }
            }
            if !emit && val > 0 {
                emit_state = state;
                emit = true;
            }
            if emit {
                let x = cell % sx;
                let t = cell / sx;
                let z = t % sz;
                let y = t / sz;
                let (mx, mz) = match mir {
                    1 => (x, sz - 1 - z),
                    2 => (sx - 1 - x, z),
                    _ => (x, z),
                };
                let (fx, fz) = match rot {
                    1 => (sz - 1 - mz, mx),
                    2 => (sx - 1 - mx, sz - 1 - mz),
                    3 => (mz, sx - 1 - mx),
                    _ => (mx, mz),
                };
                let wx = ox.wrapping_add(fx as i32);
                let wy = oy.wrapping_add(y as i32);
                let wz = oz.wrapping_add(fz as i32);
                if !clip_on || (wx >= cminx && wx <= cmaxx && wy >= cminy && wy <= cmaxy && wz >= cminz && wz <= cmaxz) {
                    if out_count >= MAX_ENTRIES { return fallback(); }
                    let op = RESULT_PTR + 4 + out_count * 16;
                    st_u32(op, wx as u32);
                    st_u32(op + 4, wy as u32);
                    st_u32(op + 8, wz as u32);
                    st_u32(op + 12, orient_state(emit_state, rot, mir));
                    out_count += 1;
                }
            }
            cell += 1;
        }
    }
    if cell != vol { return fallback(); }
    st_u32(RESULT_PTR, out_count as u32);
    LAST_COUNT = out_count as i32;
    LAST_FALLBACK = 0;
    out_count as i32
}

#[inline(always)]
unsafe fn index_record(idx: i32) -> Option<usize> {
    if idx < 0 || idx as u32 >= INDEX_COUNT { return None; }
    let off = ld_u32(BASE + INDEX_OFF + 4 + idx as usize * 8) as usize;
    if off < DATA_OFF || off >= LEN { return None; }
    Some(off)
}

#[no_mangle]
pub extern "C" fn tpl263_paint(
    idx: i32, rotation: i32, mirror: i32,
    ox: i32, oy: i32, oz: i32,
    cminx: i32, cminy: i32, cminz: i32, cmaxx: i32, cmaxy: i32, cmaxz: i32,
    keep_jigsaws: i32,
) -> i32 {
    unsafe {
        if !READY { return fallback(); }
        match index_record(idx) {
            Some(rec) => paint_record(rec, rotation, mirror, ox, oy, oz, cminx, cminy, cminz, cmaxx, cmaxy, cmaxz, keep_jigsaws),
            None => fallback(),
        }
    }
}

/// Paint a record by absolute pack offset (used for non-primary palettes).
#[no_mangle]
pub extern "C" fn tpl263_paint_at(
    rec_off: i32, rotation: i32, mirror: i32,
    ox: i32, oy: i32, oz: i32,
    cminx: i32, cminy: i32, cminz: i32, cmaxx: i32, cmaxy: i32, cmaxz: i32,
    keep_jigsaws: i32,
) -> i32 {
    unsafe {
        if !READY || rec_off <= 0 { return fallback(); }
        paint_record(rec_off as u32 as usize, rotation, mirror, ox, oy, oz, cminx, cminy, cminz, cmaxx, cmaxy, cmaxz, keep_jigsaws)
    }
}
